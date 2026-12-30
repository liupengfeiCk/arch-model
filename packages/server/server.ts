import fastify, { type FastifyRequest } from 'fastify'
import type { ServerResponse } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { watch } from 'chokidar'
import { asProblem, ensure, operations, protocolVersion, Problem, type Op } from '../contracts/index.ts'
import { routes, routeField } from '../contracts/http.ts'
import { Engine } from '../core/engine.ts'
import { atomic } from '../core/storage.ts'
import { json, read, uid, type Workspace } from '../core/paths.ts'
import { selection, notice } from './stream.ts'
import { gitWatchFiles } from '../core/git.ts'
import { attachAgent } from './embedded.ts'
import type { EmbeddedAgentAdapter } from '../contracts/embedded.ts'
import type { Tree } from '../contracts/view.ts'
import type { Actor } from '../core/strict.ts'

export type Discovery = {
  archRootId: string
  rootInstance: string
  port: number
  instanceId: string
  secret: string
  protocolVersion: number
}
const token = () => randomBytes(32).toString('base64url')
const browser: Actor = { channel: 'browser', human: true }
const ok = (value: unknown) => ({ ok: true, value })
export async function start(
  ws: Workspace,
  opts: { port?: number; idleMs?: number; assets?: string; agent?: EmbeddedAgentAdapter } = {},
) {
  const app = fastify({
    logger: false,
    bodyLimit: 8 * 1024 * 1024,
    requestTimeout: 30000,
    forceCloseConnections: true,
  })
  const engine = new Engine(ws, { writer: true, notify: changed })
  const packageRoot = new URL(import.meta.url.endsWith('.ts') ? '../../' : '../', import.meta.url)
  const assets = opts.assets ?? fileURLToPath(new URL('dist/web/', packageRoot))
  const instanceId = uid(),
    secret = token()
  const cookieName = 'arch_' + instanceId
  const tickets = new Map<string, number>(),
    sessions = new Map<string, { csrf: string; expires: number }>()
  const streams = new Map<ServerResponse, string | null>()
  const discovery = join(ws.runtime, 'server.json')
  let address = '',
    port = 0,
    closed = false,
    last = Date.now(),
    sequence = 0,
    inFlight = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const watcher = watch([ws.archRoot, ...gitWatchFiles(ws)], {
    ignoreInitial: true,
    followSymlinks: false,
    atomic: true,
    ignored: (p) => p.includes('.arch-tmp-'),
  })
  const frame = (res: ServerResponse, kind: string, value: unknown) => {
    if (!res.destroyed && !res.writableEnded) {
      if (res.writableLength > 4 * 1024 * 1024) res.destroy()
      else res.write('event: ' + kind + '\ndata: ' + JSON.stringify(value) + '\n\n')
    }
  }
  async function refresh(kind: 'ready' | 'changed', res: ServerResponse, proposalId: string | null) {
    try {
      const tree = (await engine.run('get_tree', { proposalId }, browser)) as Tree & {
        stateRevision?: string
        revision: string
      }
      frame(res, kind, selection(ws, kind, proposalId, tree))
      frame(res, 'status-invalidated', {
        sequence,
        category: kind === 'ready' ? 'snapshot' : 'workspace',
        proposalId,
        stateRevision: tree.stateRevision ?? tree.revision,
      })
    } catch (e) {
      const problem = asProblem(e)
      frame(res, 'error', notice(proposalId, problem))
      if (problem.code === 'ROOT_CHANGED') void close()
    }
  }
  function changed() {
    if (closed) return
    clearTimeout(timer)
    timer = setTimeout(() => {
      sequence++
      for (const [res, id] of streams) void refresh('changed', res, id)
    }, 90)
  }
  watcher.on('all', changed).on('error', (error) => {
    for (const [res, id] of streams) frame(res, 'error', notice(id, asProblem(error)))
  })
  function ticket() {
    ws.verify()
    const tokenValue = token()
    tickets.set(tokenValue, Date.now() + 60_000)
    return address + '/#ticket=' + tokenValue
  }
  function session(req: FastifyRequest) {
    const cookie = req.headers.cookie
      ?.split(/;\s*/)
      .find((x) => x.startsWith(cookieName + '='))
      ?.slice(cookieName.length + 1)
    const user = cookie ? sessions.get(cookie) : null
    ensure(user && user.expires > Date.now(), 'SESSION_REQUIRED', 'Open a new link with arch-model open', 401)
    user.expires = Date.now() + 12 * 3600_000
    return user
  }
  app.addHook('onRequest', async (req, res) => {
    inFlight++
    res.raw.on('close', () => {
      inFlight--
      if (req.url !== '/local/ping') last = Date.now()
    })
    res
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer')
      .header('Cache-Control', 'no-store')
      .header('Cross-Origin-Resource-Policy', 'same-origin')
      .header(
        'Content-Security-Policy',
        "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'",
      )
    ensure(req.headers.host === '127.0.0.1:' + port, 'BAD_HOST', 'Invalid Host', 403)
    ensure(!req.headers.origin || req.headers.origin === address, 'BAD_ORIGIN', 'Invalid Origin', 403)
    ensure(
      !req.headers['sec-fetch-site'] || ['none', 'same-origin'].includes(req.headers['sec-fetch-site']),
      'BAD_ORIGIN',
      'Cross-site request refused',
      403,
    )
    if (req.url.startsWith('/local/')) {
      ensure(
        !req.headers.origin && req.headers.authorization === 'Bearer ' + secret,
        'LOCAL_AUTH',
        'Invalid local session',
        403,
      )
      return
    }
    if (!req.url.startsWith('/api/')) return
    if (req.method !== 'GET') ensure(req.headers.origin === address, 'BAD_ORIGIN', 'Origin required', 403)
    if (req.url === '/api/v1/session' && req.method === 'POST') return
    const user = session(req)
    if (req.method !== 'GET')
      ensure(req.headers['x-arch-csrf'] === user.csrf, 'BAD_CSRF', 'CSRF token required', 403)
  })
  app.setErrorHandler((error, _req, res) => {
    const e = error as Error & { statusCode?: number }
    const problem = e.statusCode ? new Problem('BAD_REQUEST', e.message, e.statusCode) : asProblem(e)
    if (problem.code === 'ROOT_CHANGED') res.raw.once('close', () => void close())
    res.code(problem.status).send({ ok: false, error: problem.toJSON() })
  })
  function identity() {
    return { archRootId: ws.archRootId, rootInstance: ws.rootInstance, instanceId, protocolVersion }
  }
  app.get('/local/ping', async () => {
    ws.verify()
    return ok(identity())
  })
  app.post('/local/open', async () => ok({ url: ticket() }))
  function initialize() {
    engine.initialize()
    if (info.rootInstance !== ws.rootInstance) {
      info.rootInstance = ws.rootInstance
      atomic(discovery, json(info))
    }
  }
  app.post('/local/init', async () => {
    initialize()
    return ok({ archRoot: ws.archRoot })
  })
  app.post('/local/call/:op', async (req) => {
    const op = (req.params as { op: string }).op as Op
    const { input, channel, mcpInstanceId, sessionTag, interactive } = req.body as Record<string, unknown>
    ensure(channel === 'cli' || channel === 'mcp', 'INVALID_CLIENT', 'Expected local adapter')
    const actor: Actor = {
      channel,
      human: channel === 'cli' && interactive === true,
      mcpInstanceId: typeof mcpInstanceId === 'string' ? mcpInstanceId : undefined,
      sessionTag: typeof sessionTag === 'string' ? sessionTag.slice(0, 120) : undefined,
    }
    return ok(await engine.run(op, input, actor))
  })
  app.post('/api/v1/session', async (req, res) => {
    const value = (req.body as { ticket?: string })?.ticket ?? ''
    ensure((tickets.get(value) ?? 0) > Date.now(), 'TICKET_INVALID', 'Ticket expired or already used', 401)
    ws.verify()
    tickets.delete(value)
    // A second tab in the same browser must not invalidate an existing CSRF token.
    const existing = req.headers.cookie
      ?.split(/;\s*/)
      .find((x) => x.startsWith(cookieName + '='))
      ?.slice(cookieName.length + 1)
    const sessionData = existing ? sessions.get(existing) : undefined
    if (sessionData && sessionData.expires > Date.now()) return ok({ csrf: sessionData.csrf })
    const sid = token(),
      csrf = token()
    sessions.set(sid, { csrf, expires: Date.now() + 12 * 3600_000 })
    res.header('Set-Cookie', cookieName + '=' + sid + '; HttpOnly; Path=/; SameSite=Strict')
    return ok({ csrf })
  })
  app.get('/api/v1/session', async (req) => ok({ csrf: session(req).csrf }))
  app.post('/api/v1/init', async () => {
    initialize()
    return ok({ initialized: true })
  })
  for (const op of operations) {
    const [method, path] = routes[op]
    app.route({
      method,
      url: '/api/v1' + path,
      handler: async (req) => {
        const args = { ...((method === 'GET' ? req.query : req.body) as Record<string, unknown>) }
        if (args.open === 'true') args.open = true
        for (const [param, value] of Object.entries(req.params as Record<string, unknown>)) {
          const key = routeField(param, args.action)
          ensure(!(key in args) || value === args[key], 'ID_CONFLICT', 'Mismatched route parameter')
          args[key] = value
        }
        return ok(await engine.run(op, args, browser))
      },
    })
  }
  const detach = opts.agent
    ? attachAgent(app, engine, opts.agent, (event) => {
        for (const res of streams.keys()) frame(res, 'agent', event)
      })
    : undefined
  if (!opts.agent) app.get('/api/v1/agent', async () => ok({ enabled: false, events: [], threads: [] }))
  app.get('/api/v1/events', async (req, res) => {
    const proposalId = (req.query as { proposalId?: string }).proposalId ?? null
    res.hijack()
    const out = res.raw
    out.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    })
    out.on('close', () => streams.delete(out))
    streams.set(out, proposalId)
    await refresh('ready', out, proposalId)
  })
  app.get('/', async (_, res) =>
    res.type('text/html; charset=utf-8').send(readFileSync(join(assets, 'index.html'))),
  )
  app.get('/assets/:file', async (req, res) => {
    const { file } = req.params as { file: string }
    ensure(/^[A-Za-z0-9_-]+\.(css|js)$/.test(file), 'NOT_FOUND', 'Unknown asset', 404)
    return res
      .type(file.endsWith('.js') ? 'text/javascript' : 'text/css')
      .send(readFileSync(join(assets, 'assets', file)))
  })
  app.get('/mermaid.js', async (_, res) =>
    res.type('text/javascript').send(readFileSync(new URL('data/vendor/mermaid.min.js', packageRoot))),
  )
  let heartbeat: ReturnType<typeof setInterval> | undefined
  let closing: Promise<void> | undefined
  function close() {
    return (closing ??= shutdown())
  }
  async function shutdown() {
    closed = true
    clearTimeout(timer)
    clearInterval(heartbeat)
    detach?.()
    for (const res of streams.keys()) res.end()
    try {
      await watcher.close()
      await app.close()
      const info = read(discovery)
      if (info && JSON.parse(info).instanceId === instanceId) unlinkSync(discovery)
    } finally {
      await engine.dispose()
    }
  }
  const info: Discovery = { ...identity(), secret, port }
  try {
    address = await app.listen({ host: '127.0.0.1', port: opts.port ?? 0 })
    port = Number(new URL(address).port)
    ws.verify()
    info.port = port
    atomic(discovery, json(info))
    heartbeat = setInterval(
      () => {
        const now = Date.now()
        for (const [key, expiry] of tickets) if (expiry < now) tickets.delete(key)
        for (const [key, s] of sessions) if (s.expires < now) sessions.delete(key)
        for (const [res, id] of streams) frame(res, 'heartbeat', notice(id))
        if (opts.idleMs && !inFlight && !streams.size && !tickets.size && now - last > opts.idleMs)
          void close()
      },
      Math.min(opts.idleMs ?? 15000, 15000),
    )
    return { info, address, ticket, close }
  } catch (e) {
    await close()
    throw e
  }
}

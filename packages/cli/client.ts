import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { ensure, protocolVersion, Problem, type Op } from '../contracts/index.ts'
import { read, safeJoin, type Workspace } from '../core/paths.ts'
import { acquire } from '../core/storage.ts'
import type { Discovery } from '../server/server.ts'

export async function local(info: Discovery, route: string, input?: unknown, timeoutMs = 120000) {
  const response = await fetch('http://127.0.0.1:' + info.port + '/local/' + route, {
    headers: {
      authorization: 'Bearer ' + info.secret,
      ...(input ? { 'content-type': 'application/json' } : {}),
    },
    method: input ? 'POST' : 'GET',
    body: input ? JSON.stringify(input) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  })
  const result = (await response.json()) as {
    ok: boolean
    value: unknown
    error: { code: string; message: string; details?: unknown }
  }
  if (!result.ok || !response.ok) {
    throw new Problem(
      result.error?.code || 'UNAVAILABLE',
      result.error?.message || 'Service unavailable',
      response.status,
      result.error?.details,
    )
  }
  return result.value
}
function readDiscovery(file: string) {
  try {
    return read(file)
  } catch (e) {
    // The owner can shut down between the stat and read.
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}
export async function findServer(ws: Workspace) {
  const discovery = safeJoin(ws.runtime, 'server.json')
  const raw = readDiscovery(discovery)
  if (!raw) return
  const info = JSON.parse(raw) as Discovery
  ensure(
    info.archRootId === ws.archRootId && Number.isInteger(info.port) && info.port > 0 && info.port <= 65535,
    'BAD_DISCOVERY',
    'Invalid server metadata',
    503,
  )
  ensure(info.protocolVersion === protocolVersion, 'INCOMPATIBLE', 'Incompatible Arch Model service', 503)
  let result: Partial<Discovery>
  try {
    result = (await local(info, 'ping', undefined, 1500)) as Partial<Discovery>
  } catch (error) {
    if (error instanceof Problem && error.code === 'ROOT_CHANGED') {
      // The old instance is draining. Never remove another writer's discovery file.
      for (let i = 0; i < 40 && readDiscovery(discovery) === raw; i++) await delay(50)
    }
    return
  }
  ensure(
    result.archRootId === ws.archRootId &&
      result.instanceId === info.instanceId &&
      result.protocolVersion === protocolVersion,
    'INCOMPATIBLE',
    'Connected to a different workspace or incompatible service',
    503,
  )
  ensure(
    result.rootInstance === ws.rootInstance,
    'ROOT_CHANGED',
    'Workspace instance changed. Reopen the workspace.',
    409,
  )
  return { ...info, rootInstance: result.rootInstance }
}
export async function connect(ws: Workspace) {
  for (let i = 0; i < 100; i++) {
    const existing = await findServer(ws)
    if (existing) return existing
    let release: () => void
    try {
      release = acquire(ws, 'bootstrap')
    } catch (e) {
      if (!(e instanceof Problem && e.code === 'WORKSPACE_BUSY')) throw e
      await delay(120)
      continue
    }
    try {
      return (await findServer(ws)) ?? (await launchWriter(ws))
    } finally {
      release()
    }
  }
  throw new Problem('WORKSPACE_BUSY', 'A local service is still starting', 409)
}
async function launchWriter(ws: Workspace) {
  const entry = new URL(import.meta.url.endsWith('.ts') ? '../../dist/cli.js' : './cli.js', import.meta.url)
  const child = spawn(
    process.execPath,
    [fileURLToPath(entry), 'serve', '--background', '--workspace', ws.projectRoot],
    {
      env: { ...process.env, ARCH_MODEL_STATE_DIR: ws.state },
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    },
  )
  let failed: Error | undefined
  child.on('error', (error) => {
    failed = error
  })
  child.unref()
  for (let i = 0; i < 100; i++) {
    if (failed) throw failed
    await delay(120)
    const info = await findServer(ws)
    if (info) return info
    if (child.exitCode !== null && i > 20) break
  }
  throw new Problem(
    'START_FAILED',
    'Unable to start local writer. Run arch-model serve for diagnostics.',
    503,
  )
}
export async function call(
  ws: Workspace,
  op: Op,
  input: unknown,
  source: { channel: 'cli' | 'mcp'; interactive?: boolean; sessionTag?: string; mcpInstanceId?: string },
) {
  const server = await connect(ws)
  try {
    return await local(server, 'call/' + op, { input, ...source })
  } catch (e) {
    if (e instanceof Problem) throw e
    throw new Problem(
      'CONNECTION_LOST',
      'Lost connection. Check operation get with the same operationId before retrying.',
      503,
    )
  }
}

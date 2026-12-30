import { expect, it, vi } from 'vitest'
import { join, resolve } from 'node:path'
import { readFileSync, renameSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { fixture, put } from './fixtures.ts'
import { bind } from '../../packages/core/paths.ts'
import { start } from '../../packages/server/server.ts'
import { selectChannel, type AgentCapabilities } from '../../packages/contracts/index.ts'
import { connect, findServer, local } from '../../packages/cli/client.ts'

it('R-02 R-08: validate live identity, support service init and serve built assets from source', async () => {
  const { ws, project, state } = fixture()
  const live = await start(ws)
  try {
    expect((await fetch(live.address)).status).toBe(200)
    const script = await fetch(live.address + '/mermaid.js')
    expect(script.status).toBe(200)
    await script.body?.cancel()
    const first = ws.rootInstance
    await local(live.info, 'init', {})
    expect(ws.rootInstance).not.toBe(first)
    expect(await findServer(bind(project, state))).toMatchObject({
      instanceId: live.info.instanceId,
      rootInstance: ws.rootInstance,
    })
  } finally {
    await live.close()
  }
})

it('R-02 R-12: a stale service drains and concurrent cold clients share the replacement', async () => {
  const { ws, project, state, root } = fixture()
  const live = await start(ws)
  put(join(ws.archRoot, 'context.mmd'), 'flowchart LR\nA-->B')
  const current = bind(project, state)
  const counter = join(root, 'launch-count.txt')
  const marker = join(root, 'record-launch.mjs')
  put(
    marker,
    "import {appendFileSync} from 'node:fs'\nif(process.argv.includes('--background')) appendFileSync(" +
      JSON.stringify(counter) +
      ", process.pid+'\\n')",
  )
  vi.stubEnv('NODE_OPTIONS', '--import=' + pathToFileURL(marker).href)
  vi.stubEnv('ARCH_MODEL_IDLE_MS', '1400')
  try {
    expect(await findServer(current)).toBeUndefined()
    const servers = await Promise.all(Array.from({ length: 4 }, () => connect(current)))
    expect(readFileSync(counter, 'utf8').trim().split('\n')).toHaveLength(1)
    expect(new Set(servers.map((s) => s.instanceId)).size).toBe(1)
    expect(servers[0].instanceId).not.toBe(live.info.instanceId)
    expect(servers[0].rootInstance).toBe(current.rootInstance)
    expect(await local(servers[0], 'call/get_status', { channel: 'cli', input: {} })).toMatchObject({
      initialized: true,
    })
  } finally {
    vi.unstubAllEnvs()
    await live.close()
    await expect.poll(() => findServer(current), { timeout: 10000 }).toBeUndefined()
  }
})

it('R-02: a ticket issued before an external root creation cannot open a stale session', async () => {
  const { ws } = fixture()
  const live = await start(ws)
  try {
    const ticket = new URL(live.ticket()).hash.slice(8)
    put(join(ws.archRoot, 'context.mmd'), 'flowchart LR\nA-->B')
    const result = await fetch(live.address + '/api/v1/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: live.address },
      body: JSON.stringify({ ticket }),
    })
    expect(result.status).toBe(409)
    expect(result.headers.has('set-cookie')).toBe(false)
    expect(await result.json()).toMatchObject({ error: { code: 'ROOT_CHANGED' } })
  } finally {
    await live.close()
  }
})
it('R-02: replacing an existing root rejects stale open requests and reconnects the persistent MCP adapter', async () => {
  const path = 'context.mmd'
  const { ws, project, state, root } = fixture({ [path]: 'flowchart LR\nA-->B' })
  const live = await start(ws)
  const client = new Client({ name: 'rebind', version: '1' })
  const cli = resolve('dist/cli.js')
  const env = { ARCH_MODEL_STATE_DIR: state, ARCH_MODEL_IDLE_MS: '2000' }
  let current = ws
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [cli, 'mcp', '-w', project],
        env,
        stderr: 'pipe',
      }),
    )
    const diagram = async () =>
      (await client.callTool({ name: 'arch_get_diagram', arguments: { path } })).structuredContent
    expect(await diagram()).toMatchObject({ value: { body: 'flowchart LR\nA-->B' } })
    renameSync(ws.archRoot, join(root, 'original'))
    put(join(ws.archRoot, path), 'flowchart LR\nB-->C')
    current = bind(project, state)
    expect(current.rootInstance).not.toBe(ws.rootInstance)
    await expect(local(live.info, 'open', {})).rejects.toMatchObject({ code: 'ROOT_CHANGED' })
    expect(await diagram()).toMatchObject({ value: { body: 'flowchart LR\nB-->C' } })
    expect(await findServer(current)).toMatchObject({ rootInstance: current.rootInstance })
  } finally {
    await client.close()
    await live.close()
    await expect.poll(() => findServer(current), { timeout: 10000 }).toBeUndefined()
  }
})

it.runIf(process.platform === 'win32')(
  'R-04: take over an abandoned global mutex even with another handle open',
  async () => {
    const { ws, project, state } = fixture()
    const kernel = (await import('koffi')).load('kernel32.dll')
    const open = kernel.func('intptr_t __stdcall OpenMutexW(uint32, int, str16)')
    const close = kernel.func('int __stdcall CloseHandle(intptr_t)')
    const child = spawn(process.execPath, [resolve('dist/cli.js'), 'serve', '-w', project, '--json'], {
      env: { ...process.env, ARCH_MODEL_STATE_DIR: state },
      windowsHide: true,
    })
    let handle
    try {
      await Promise.race([
        once(createInterface(child.stdout), 'line'),
        once(child, 'exit').then(() => {
          throw Error('Failed to start writer')
        }),
      ])
      handle = open(0x100000, 0, 'Global\\ArchModel-Writer-' + ws.archRootId)
      expect(Number(handle)).not.toBe(0)
      const stopped = once(child, 'exit')
      child.kill('SIGKILL')
      await stopped
      const next = await start(ws)
      await next.close()
    } finally {
      if (handle) close(handle)
      if (child.exitCode === null && !child.signalCode) child.kill()
    }
  },
)

it('A33: chooses a channel per operation, never delegates user decisions', () => {
  const capabilities: AgentCapabilities = {
    mcp: ['arch_get_tree'],
    shell: true,
    sessionIdentity: 'unknown',
    skillDiscovery: false,
    deepLink: false,
    embeddedSession: false,
  }
  expect(selectChannel('get_tree', capabilities)).toBe('mcp')
  expect(selectChannel('diagram_write', capabilities)).toBe('cli')
  expect(selectChannel('diagram_write', { ...capabilities, shell: false })).toBe('text')
  expect(selectChannel('proposal_action', capabilities)).toBe('human')
})
it('A30: HTTP requires ticket, origin and CSRF; CLI and MCP see the same state', async () => {
  const { ws, project, state } = fixture({ 'context.mmd': 'flowchart LR\nA-->B' })
  const service = await start(ws)
  const { address } = service
  const cli = resolve('dist/cli.js')
  const client = new Client({ name: 'workspace-test', version: '1' })
  try {
    expect((await findServer(ws))?.port).toBe(service.info.port)
    const api = address + '/api/v1'
    const ticket = new URL(service.ticket()).hash.slice(8)
    const hdr = { 'content-type': 'application/json', origin: address }
    const send = () =>
      fetch(api + '/session', { method: 'POST', headers: hdr, body: JSON.stringify({ ticket }) })
    expect((await fetch(api + '/tree')).status).toBe(401)
    const session = await send()
    expect(session.status).toBe(200)
    const cookie = session.headers.get('set-cookie')!.split(';')[0]
    const csrf = ((await session.json()) as any).value.csrf
    expect((await send()).status).toBe(401)
    const doc = (
      (await (await fetch(api + '/diagram?path=context.mmd', { headers: { cookie } })).json()) as any
    ).value
    const review = {
      operationId: 'review1',
      path: 'context.mmd',
      message: 'browser message',
      kind: 'question',
      expectedRevision: doc.revision,
    }
    const post = (headers: Record<string, string>) =>
      fetch(api + '/reviews', {
        method: 'POST',
        headers: { ...hdr, cookie, ...headers },
        body: JSON.stringify(review),
      })
    expect((await post({})).status).toBe(403)
    expect((await post({ origin: 'https://invalid.local', 'x-arch-csrf': csrf })).status).toBe(403)
    expect((await post({ 'x-arch-csrf': csrf })).status).toBe(200)
    const env = { ...process.env, ARCH_MODEL_STATE_DIR: state }
    const cmd = (args: string[]) =>
      promisify(execFile)(process.execPath, [cli, ...args, '--workspace', project, '--json'], { env })
    expect(JSON.parse((await cmd(['review', 'list'])).stdout).value[0].message).toBe('browser message')
    await expect(cmd(['proposal', 'approve', 'test'])).rejects.toMatchObject({
      code: 2,
      stdout: expect.stringContaining('HUMAN_ONLY'),
    })
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [cli, 'mcp', '--workspace', project],
      env: { ARCH_MODEL_STATE_DIR: state },
      stderr: 'pipe',
    })
    await client.connect(transport)
    const catalog = (await client.listTools()).tools
    const tools = catalog.map((t) => t.name)
    expect(catalog.find((t) => t.name === 'arch_get_diagram')?.annotations?.readOnlyHint).toBe(true)
    for (const name of ['arch_diagram_write', 'arch_proposal_write']) {
      expect(catalog.find((t) => t.name === name)?.annotations).toMatchObject({
        readOnlyHint: false,
        destructiveHint: true,
      })
    }
    expect(tools).toContain('arch_review_reply')
    expect(tools).not.toContain('arch_proposal_action')
    expect(tools).not.toContain('arch_diagram_delete')
    const get = await client.callTool({ name: 'arch_get_diagram', arguments: { path: 'context.mmd' } })
    expect(get.isError).toBeFalsy()
    const diagram = (get.structuredContent as any).value
    const thread = diagram.reviews[0]
    expect(thread.message).toBe('browser message')
    const result = await client.callTool({
      name: 'arch_review_reply',
      arguments: {
        path: diagram.path,
        expectedRevision: diagram.revision,
        expectedThreadDigest: thread.threadDigest,
        reviewId: thread.id,
        operationId: 'reply-1',
        message: 'MCP response',
      },
    })
    expect(result.isError, JSON.stringify(result.content)).toBeFalsy()
    expect(readFileSync(join(ws.archRoot, 'context.mmd'), 'utf8')).toContain('MCP response')
    await expect(
      local(service.info, 'call/proposal_action', { channel: 'mcp', interactive: true, input: {} }),
    ).rejects.toMatchObject({ code: 'HUMAN_ONLY' })
  } finally {
    await client.close()
    await service.close()
  }
})

it('A02, A12, A20, A37: real background bootstrap, forced stop, CLI modeling and MCP reconnect', async () => {
  const { project, state } = fixture({})
  const cli = resolve('dist/cli.js')
  const env = { ...process.env, ARCH_MODEL_STATE_DIR: state, ARCH_MODEL_IDLE_MS: '1800' }
  const invoke = async (args: string[], input?: unknown) => {
    const child = spawn(process.execPath, [cli, ...args, '-w', project, '--json'], { env, windowsHide: true })
    let stdout = '',
      stderr = ''
    child.stdout.on('data', (v) => (stdout += v))
    child.stderr.on('data', (v) => (stderr += v))
    child.stdin.end(input ? JSON.stringify(input) : '')
    const [code] = await once(child, 'close')
    expect(code, stdout + stderr).toBe(0)
    return JSON.parse(stdout).value
  }
  await invoke(['init'])
  const server = spawn(process.execPath, [cli, 'serve', '-w', project, '--json'], { env, windowsHide: true })
  const lines = createInterface(server.stdout)
  const ws = bind(project, state)
  const client = new Client({ name: 'reconnect', version: '1' })
  try {
    await once(lines, 'line')
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [cli, 'mcp', '-w', project],
      env: { ARCH_MODEL_STATE_DIR: state, ARCH_MODEL_IDLE_MS: '1800' },
      stderr: 'pipe',
    })
    await client.connect(transport)
    const status = await client.callTool({ name: 'arch_get_status', arguments: {} })
    const initial = (status.structuredContent as any).value
    const exit = once(server, 'exit')
    server.kill('SIGKILL')
    await exit
    const reconnect = await client.callTool({ name: 'arch_get_status', arguments: {} })
    const later = (reconnect.structuredContent as any).value
    expect(later.mcpInstanceId).toBe(initial.mcpInstanceId)
    expect(later.archRootId).toBe(initial.archRootId)
    const data = {
      operationId: 'write-cli',
      intent: 'model',
      path: 'battle/context.mmd',
      expectedRevision: null,
      body: 'flowchart LR\nX-->Y',
    }
    const result = await invoke(['diagram', 'write'], data)
    expect(result.next.revision).toBeTruthy()
    expect(
      (await client.callTool({ name: 'arch_get_diagram', arguments: { path: data.path } })).structuredContent,
    ).toMatchObject({ value: { revision: result.next.revision } })
    expect((await invoke(['operation', 'get', 'write-cli'])).next.revision).toBe(result.next.revision)
    await expect.poll(() => findServer(ws), { timeout: 10000 }).toBeUndefined()
    expect((await invoke(['diagram', 'write'], data)).next.revision).toBe(result.next.revision)
  } finally {
    await client.close()
    if (server.exitCode === null && !server.signalCode) server.kill()
    await expect.poll(() => findServer(ws), { timeout: 10000 }).toBeUndefined()
  }
}, 45000)

it('A11 A12: streams the old tree envelope, scoped invalidation and candidate failures', async () => {
  const { parseLiveFramePayload } = await import('../../src/dto/stream.ts')
  const { ws } = fixture({ 'area/context.mmd': 'flowchart LR\nA-->B\n%% @review id=r2 | question' })
  const service = await start(ws)
  const base = service.address + '/api/v1'
  const controller = new AbortController()
  try {
    const exchange = (cookie?: string) =>
      fetch(base + '/session', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: service.address,
          ...(cookie ? { cookie } : {}),
        },
        body: JSON.stringify({ ticket: new URL(service.ticket()).hash.slice(8) }),
      })
    const response = await exchange()
    const cookie = response.headers.get('set-cookie')!.split(';')[0]
    const token = ((await response.json()) as any).value.csrf
    expect(((await (await exchange(cookie)).json()) as any).value.csrf).toBe(token)
    async function listen(query: string) {
      const response = await fetch(base + '/events' + query, {
        headers: { cookie },
        signal: controller.signal,
      })
      const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = ''
      return async () => {
        while (!buffer.includes('\n\n')) {
          const { value, done } = await reader.read()
          if (done) throw Error('incomplete frame')
          buffer += value
        }
        const [name, data] = buffer.slice(0, buffer.indexOf('\n\n')).split('\n')
        buffer = buffer.slice(buffer.indexOf('\n\n') + 2)
        return { name: name.slice(7), value: JSON.parse(data.slice(6)) }
      }
    }
    const next = await listen('')
    const ready = parseLiveFramePayload((await next()).value)
    expect(ready.tree?.nodes[0]).toMatchObject({ type: 'DIR', openAnnotations: 1, name: 'area' })
    const initial = await next()
    expect(initial).toMatchObject({ name: 'status-invalidated', value: { sequence: 0, proposalId: null } })
    const { put } = await import('./fixtures.ts')
    put(join(ws.archRoot, 'area/other.mmd'), 'flowchart LR\n B-->A')
    const changed = parseLiveFramePayload((await next()).value)
    expect(changed.type).toBe('changed')
    expect(changed.tree?.nodes[0].children.length).toBe(2)
    expect((await next()).value.sequence).toBeGreaterThan(initial.value.sequence)
    const fail = await listen('?proposalId=unknown')
    expect(parseLiveFramePayload((await fail()).value)).toMatchObject({
      type: 'error',
      candidateCleared: true,
      tree: null,
    })
  } finally {
    controller.abort()
    await service.close()
  }
})
it('A33: host handoffs start as text and never put user content in a link', async () => {
  const { handoffs } = await import('../../integrations/handoff.ts')
  const task = {
    taskId: 'task-9',
    projectRoot: 'C:\\工作 区',
    mode: 'read-only' as const,
    proposalId: null,
    diagrams: [{ path: 'battle.mmd', nodeIds: ['SecretNode'], revision: 'unused' }],
    expires: 99,
  }
  const features = { skillDiscovery: false, deepLink: false }
  for (const target of Object.values(handoffs)) {
    const result = target.render(task, 'SensitiveNote', features)
    expect(result.href).toBeUndefined()
    expect(result.text).toContain('task check task-9')
    expect(result.text).toContain('SecretNode')
  }
  const codex = handoffs.codex.render(task, 'SensitiveNote', { skillDiscovery: true, deepLink: true })
  expect(codex.text).toContain('$arch-review')
  const address = new URL(codex.href!)
  expect(address.searchParams.get('path')).toEqual(task.projectRoot)
  expect(address.searchParams.get('prompt')).toContain(task.taskId)
  expect(decodeURIComponent(codex.href!)).not.toMatch(/SecretNode|SensitiveNote|unused/)
})

it('A30 A34 A37 A42: CLI and MCP implement two files without a task, batch or approval tool', async () => {
  const { ws, project, state } = fixture({
    'battle/a.mmd': 'flowchart LR\nA-->B',
    'battle/b.mmd': 'flowchart LR\nC-->D',
  })
  const service = await start(ws)
  const uri = service.address + '/api/v1'
  const cli = resolve('dist/cli.js')
  const client = new Client({ name: 'full-client', version: '1' })
  const env = { ...process.env, ARCH_MODEL_STATE_DIR: state }
  let n = 0
  async function shell(args: string[], body?: object) {
    const child = spawn(process.execPath, [cli, ...args, '--json', '-w', project], { env, windowsHide: true })
    let result = '',
      error = ''
    child.stdout.on('data', (b) => (result += b))
    child.stderr.on('data', (b) => (error += b))
    child.stdin.end(body ? JSON.stringify({ ...body, operationId: 'cli-' + n++ }) : '')
    expect((await once(child, 'close'))[0], error + result).toBe(0)
    return JSON.parse(result).value
  }
  async function mcp(op: string, args: Record<string, unknown> = {}, write = false) {
    const data = await client.callTool({
      name: 'arch_' + op,
      arguments: { ...args, ...(write ? { operationId: 'mcp-' + n++ } : {}) },
    })
    expect(data.isError, JSON.stringify(data.content)).toBeFalsy()
    return (data.structuredContent as any).value
  }
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [cli, 'mcp', '-w', project],
        env: { ARCH_MODEL_STATE_DIR: state },
        stderr: 'pipe',
      }),
    )
    const proposalId = 'two'
    const { next } = await mcp(
      'proposal_write',
      { proposalId, proposalRevision: null, meta: { title: 'Test', scope: ['battle'] } },
      true,
    )
    const versions = ({ proposalRevision, stateRevision }: Record<string, string>) => ({
      proposalId,
      proposalRevision,
      stateRevision,
    })
    const one = 'battle/a.mmd',
      two = 'battle/b.mmd'
    const body1 = 'flowchart LR\nB-->A',
      body2 = 'flowchart LR\nD-->C'
    const first = (await mcp('get_diagram', { path: one })).revision
    const second = (await mcp('get_diagram', { path: two })).revision
    const firstResult = await shell(['diagram', 'write'], {
      ...versions(next),
      intent: 'candidate',
      path: one,
      mode: 'replace',
      expectedRevision: null,
      expectedSourceRevision: first,
      body: body1,
    })
    await mcp(
      'diagram_write',
      {
        ...versions(firstResult.next),
        intent: 'candidate',
        path: two,
        mode: 'replace',
        expectedRevision: null,
        expectedSourceRevision: second,
        body: body2,
      },
      true,
    )
    const preview = await mcp('proposal_progress', { proposalId })
    expect(preview.remaining).toEqual([one, two])
    expect(await mcp('proposal_check', { proposalId })).toMatchObject({
      passed: true,
      readyForArchive: false,
      target: preview.targetCheck,
    })
    const ticket = new URL(service.ticket()).hash.slice(8)
    const headers = { origin: service.address, 'content-type': 'application/json' }
    const session = await fetch(uri + '/session', {
      method: 'POST',
      headers,
      body: JSON.stringify({ ticket }),
    })
    const cookie = session.headers.get('set-cookie')!.split(';')[0]
    const csrf = ((await session.json()) as any).value.csrf
    const approval = await fetch(uri + '/proposals/two/actions', {
      method: 'POST',
      headers: { ...headers, cookie, 'x-arch-csrf': csrf },
      body: JSON.stringify({
        ...versions(preview),
        previewDigest: preview.previewDigest,
        confirmed: true,
        action: 'approve',
        operationId: 'editor',
      }),
    })
    const result = ((await approval.json()) as any).value
    expect(result.authorizationId).toBeTruthy()
    const implementation = { intent: 'implement', authorizationId: result.authorizationId }
    const partial = await mcp(
      'diagram_write',
      { ...versions(result.next), ...implementation, path: one, body: body1, expectedRevision: first },
      true,
    )
    expect((await mcp('proposal_progress', { proposalId })).remaining).toEqual([two])
    expect(await shell(['check', '--proposal', proposalId])).toMatchObject({
      passed: true,
      phase: 'Converging',
      readyForArchive: false,
      blockers: ['differences-remain'],
    })
    const done = await shell(['diagram', 'write'], {
      ...versions(partial.next),
      ...implementation,
      path: two,
      body: body2,
      expectedRevision: second,
    })
    expect(done.next.phase).toBe('Reviewing')
    expect(await shell(['check', '--proposal', proposalId])).toMatchObject({
      passed: true,
      readyForArchive: true,
    })
    expect((await mcp('proposal_progress', { proposalId })).phase).toBe('Reviewing')
    const { existsSync } = await import('node:fs')
    expect(existsSync(ws.tasks)).toBe(false)
    expect(existsSync(join(ws.archRoot, '.evolve/two/.evidence'))).toBe(false)
  } finally {
    await client.close()
    await service.close()
  }
}, 45000)

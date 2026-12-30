import { spawn } from 'node:child_process'
import { mkdirSync, renameSync } from 'node:fs'
import { bind } from '../../packages/core/paths.ts'
import { once } from 'node:events'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { fixture } from './fixtures.ts'
import { CodexAdapter } from '../../integrations/codex.ts'
import { stdio, type Connect, type RpcEvent } from '../../integrations/codex-rpc.ts'
import { embeddedAction, type AgentEvent } from '../../packages/contracts/embedded.ts'

function simulation() {
  const { ws, root } = fixture({ 'context.mmd': 'flowchart LR\nA-->B' })
  const calls: string[] = [],
    responses: unknown[] = []
  let receive!: (data: RpcEvent) => void
  let drop!: () => void
  let cwd = ws.projectRoot
  const connect: Connect = (event, closed) => {
    receive = event
    drop = closed
    return {
      async request(method, params) {
        calls.push(method)
        if (method === 'thread/start' || method === 'thread/read' || method === 'thread/resume') {
          return {
            thread: {
              id: 'thread-1',
              cwd,
              turns: method === 'thread/start' ? [] : [{ id: 'one', status: 'interrupted' }],
            },
          }
        }
        if (method === 'turn/start') {
          expect(params).toMatchObject({
            threadId: 'thread-1',
            approvalPolicy: 'on-request',
            approvalsReviewer: 'user',
          })
          return { turn: { id: 'one', status: 'inProgress' } }
        }
        return {}
      },
      notify(method) {
        calls.push(method)
      },
      reply(id, result) {
        responses.push({ id, result })
      },
      close() {
        closed()
      },
    }
  }
  const adapter = new CodexAdapter(ws, connect)
  const events: AgentEvent[] = []
  adapter.subscribe((event) => events.push(event))
  return {
    adapter,
    ws,
    connect,
    calls,
    events,
    responses,
    drop: () => drop(),
    receive: (data: RpcEvent) => receive(data),
    move: () => {
      cwd = root
    },
  }
}
it('M6: emits only scoped events, supports one-time approvals, interruption and explicit recovery', async () => {
  const { adapter, calls, events, responses, receive, drop, move } = simulation()
  const { threadId } = await adapter.start('read-only')
  expect(calls).toEqual(['initialize', 'initialized', 'thread/start'])
  await adapter.send(threadId, 'example task')
  await expect(adapter.send(threadId, 'example task')).rejects.toMatchObject({ code: 'AGENT_BUSY' })
  const params = { threadId, turnId: 'one' }
  receive({
    method: 'item/agentMessage/delta',
    params: { ...params, threadId: 'wrong', delta: 'not visible' },
  })
  receive({
    method: 'item/agentMessage/delta',
    params: { ...params, delta: '你好', internal: 'not visible' },
  })
  expect(events.at(-1)).toEqual({ type: 'text', threadId, text: '你好' })
  expect(JSON.stringify(events)).not.toContain('not visible')
  receive({
    method: 'item/commandExecution/requestApproval',
    id: 22,
    params: { ...params, command: 'node --test' },
  })
  const approval = events.at(-1)
  if (approval?.type !== 'approval') throw Error('missing approval')
  adapter.respond(threadId, approval.requestId, true)
  expect(responses).toEqual([{ id: 22, result: { decision: 'accept' } }])
  expect(() => adapter.respond(threadId, approval.requestId, true)).toThrow()
  receive({ method: 'item/fileChange/requestApproval', id: 23, params: { ...params, itemId: 'opaque' } })
  const file = events.at(-1)
  if (file?.type !== 'approval') throw Error('missing file change request')
  expect(file.allow).toBe(false)
  expect(() => adapter.respond(threadId, file.requestId, true)).toThrow()
  adapter.respond(threadId, file.requestId, false)
  expect(responses.at(-1)).toMatchObject({ id: 23, result: { decision: 'decline' } })
  await adapter.interrupt(threadId)
  expect(calls.at(-1)).toBe('turn/interrupt')
  drop()
  await expect(adapter.send(threadId, 'retry')).rejects.toMatchObject({ code: 'AGENT_DISCONNECTED' })
  await adapter.resume(threadId)
  expect(calls.slice(-2)).toEqual(['thread/read', 'thread/resume'])
  expect(events.at(-1)).toMatchObject({ state: 'resumed', lastTurn: 'interrupted' })
  expect(calls.filter((c) => c === 'turn/start')).toHaveLength(1)
  await expect(adapter.resume('external')).rejects.toMatchObject({ code: 'THREAD_MISMATCH' })
  move()
  await expect(adapter.resume(threadId)).rejects.toMatchObject({ code: 'THREAD_MISMATCH' })
  expect(
    embeddedAction.safeParse({ action: 'send', threadId, taskId: 'task', note: 'hi', cwd: '/other' }).success,
  ).toBe(false)
  expect(embeddedAction.safeParse({ method: 'turn/start', params: {} }).success).toBe(false)
  adapter.dispose()
})
it('C27: thread listing and resume both reject a replaced physical root before any RPC', async () => {
  const { adapter, ws, calls, connect } = simulation()
  const { threadId } = await adapter.start('workspace-write')
  expect(adapter.listThreads()).toEqual([threadId])
  adapter.dispose()
  renameSync(ws.archRoot, join(ws.projectRoot, 'previous'))
  mkdirSync(ws.archRoot)
  const fresh = new CodexAdapter(bind(ws.projectRoot, ws.state), connect)
  const before = calls.length
  try {
    expect(fresh.listThreads()).toEqual([])
    await expect(fresh.resume(threadId)).rejects.toMatchObject({ code: 'THREAD_MISMATCH' })
    expect(calls).toHaveLength(before)
  } finally {
    fresh.dispose()
  }
})
it.runIf(process.env.ARCH_MODEL_TEST_CODEX)(
  'M6: isolated Codex app-server handshake without launching a turn',
  async () => {
    const { project, root } = fixture()
    const home = join(root, 'isolated-home')
    mkdirSync(home)
    const child = spawn(process.env.ARCH_MODEL_TEST_CODEX!, ['app-server'], {
      cwd: project,
      windowsHide: true,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        TEMP: root,
        TMP: root,
        HOME: home,
        USERPROFILE: home,
        LOCALAPPDATA: home,
        APPDATA: home,
        CODEX_HOME: home,
      },
    })
    const end = once(child, 'exit')
    const rpc = stdio(
      child,
      () => {},
      () => {},
    )
    try {
      const result = await rpc.request('initialize', {
        clientInfo: { name: 'arch_model', version: '0.6.0', title: 'Arch Model' },
      })
      expect(result).toMatchObject({ userAgent: expect.any(String) })
      rpc.notify('initialized')
    } finally {
      rpc.close()
      await end
    }
  },
)

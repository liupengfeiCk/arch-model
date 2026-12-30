import { realpathSync, readdirSync } from 'node:fs'
import { z } from 'zod'
import type { AgentEvent, EmbeddedAgentAdapter, EmbeddedSession } from '../packages/contracts/embedded.ts'
import { ensure, id } from '../packages/contracts/index.ts'
import { json, read, safeJoin, uid, probe, type Workspace } from '../packages/core/paths.ts'
import { atomic } from '../packages/core/storage.ts'
import { connectCodex, type AppServerRpc, type Connect, type RpcEvent } from './codex-rpc.ts'

const turn = z.object({ id, status: z.string() })
const thread = z.object({ thread: z.object({ id, cwd: z.string(), turns: z.array(turn).default([]) }) })
const policy = { approvalPolicy: 'on-request', approvalsReviewer: 'user' }
const binding = z.object({
  threadId: id,
  archRootId: z.string(),
  rootInstance: z.string(),
  projectRoot: z.string(),
  access: z.enum(['read-only', 'workspace-write']),
})
const label = (value: unknown) => (typeof value === 'string' ? value : '')
const sessionKey = (name: string) => 'codex/' + id.parse(name) + '.json'
type Approval = { rpcId: number | string; turnId: string; allow: boolean }

export class CodexAdapter implements EmbeddedAgentAdapter {
  private rpc?: AppServerRpc
  private active?: EmbeddedSession
  private approvals = new Map<string, Approval>()
  private listeners = new Set<(event: AgentEvent) => void>()
  private changes = new Map<string, string>()
  private endedTurns = new Set<string>()
  constructor(
    private ws: Workspace,
    private connect: Connect = connectCodex(ws),
  ) {}
  subscribe(listener: (event: AgentEvent) => void) {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  private emit(event: AgentEvent) {
    for (const cb of this.listeners) cb(event)
  }
  private async open() {
    this.ws.verify()
    ensure(!this.active?.turnId, 'AGENT_BUSY', 'Wait or interrupt the current turn', 409)
    if (!this.rpc) {
      const rpc = this.connect(
        (data) => this.onEvent(data),
        () => {
          if (this.rpc !== rpc) return
          this.rpc = undefined
          this.active = undefined
          this.changes.clear()
          this.approvals.clear()
          this.emit({ type: 'disconnected', reason: '连接已中断，请先恢复会话并核对上次回合。' })
        },
      )
      this.rpc = rpc
      try {
        await rpc.request('initialize', {
          clientInfo: { name: 'arch_model', version: '0.6.0', title: 'Arch Model' },
        })
        rpc.notify('initialized')
      } catch (error) {
        rpc.close()
        throw error
      }
    }
    return this.rpc
  }
  private checkThread(response: unknown, expected?: string) {
    this.ws.verify()
    const result = thread.parse(response).thread
    ensure(
      (!expected || result.id === expected) && realpathSync.native(result.cwd) === this.ws.projectRoot,
      'THREAD_MISMATCH',
      'Codex thread does not belong to this project',
      403,
    )
    return result
  }
  async start(access: EmbeddedSession['access']) {
    const rpc = await this.open()
    const { id: threadId } = this.checkThread(
      await rpc.request('thread/start', { cwd: this.ws.projectRoot, sandbox: access, ...policy }),
    )
    atomic(
      safeJoin(this.ws.runtime, sessionKey(threadId)),
      json({
        threadId,
        archRootId: this.ws.archRootId,
        rootInstance: this.ws.rootInstance,
        projectRoot: this.ws.projectRoot,
        access,
      }),
    )
    this.active = { threadId, access }
    this.emit({ type: 'thread', threadId, state: 'ready' })
    return this.active
  }
  private bindingFor(threadId: string) {
    try {
      const source = read(safeJoin(this.ws.runtime, sessionKey(threadId)))
      if (!source) return
      const saved = binding.parse(JSON.parse(source))
      if (
        saved.threadId === threadId &&
        saved.archRootId === this.ws.archRootId &&
        saved.rootInstance === this.ws.rootInstance &&
        saved.projectRoot === this.ws.projectRoot
      )
        return saved
    } catch {
      /* Ignore unreadable, malformed, and pre-binding session records. */
    }
  }
  listThreads() {
    this.ws.verify()
    const dir = safeJoin(this.ws.runtime, 'codex')
    if (!probe(dir)) return []
    return readdirSync(dir)
      .filter((name) => name.endsWith('.json'))
      .map((name) => name.slice(0, -5))
      .filter((id) => !!this.bindingFor(id))
  }
  async resume(threadId: string) {
    this.ws.verify()
    const saved = this.bindingFor(threadId)
    ensure(saved, 'THREAD_MISMATCH', 'Select a thread created in this physical workspace', 403)
    const rpc = await this.open()
    // Inspect before resuming. Neither this code nor the browser resends a turn.
    const before = this.checkThread(
      await rpc.request('thread/read', { threadId, includeTurns: true }),
      threadId,
    )
    const next = this.checkThread(
      await rpc.request('thread/resume', {
        threadId,
        cwd: this.ws.projectRoot,
        sandbox: saved.access,
        ...policy,
      }),
      threadId,
    )
    const last = next.turns.at(-1) ?? before.turns.at(-1)
    this.active = {
      threadId,
      access: saved.access,
      turnId: last?.status === 'inProgress' ? last.id : undefined,
    }
    this.emit({ type: 'thread', threadId, state: 'resumed', lastTurn: last?.status })
    return this.active
  }
  private session(threadId: string) {
    this.ws.verify()
    ensure(
      this.active?.threadId === threadId && this.rpc,
      'AGENT_DISCONNECTED',
      'Select or resume this thread first',
      409,
    )
    return this.active
  }
  async send(threadId: string, text: string) {
    const current = this.session(threadId)
    ensure(!current.turnId, 'AGENT_BUSY', 'A turn is still running', 409)
    const result = await this.rpc!.request('turn/start', {
      threadId,
      input: [{ type: 'text', text }],
      ...policy,
    })
    const value = z.object({ turn }).parse(result).turn
    if (!this.endedTurns.has(value.id) && value.status === 'inProgress') {
      current.turnId = value.id
      this.emit({ type: 'turn', threadId, turnId: value.id, status: value.status })
    }
  }
  async interrupt(threadId: string) {
    const { turnId } = this.session(threadId)
    ensure(turnId, 'NO_TURN', 'No running turn', 409)
    await this.rpc!.request('turn/interrupt', { threadId, turnId })
  }
  respond(threadId: string, requestId: string, accept: boolean) {
    const current = this.session(threadId)
    const pending = this.approvals.get(requestId)
    ensure(
      pending && pending.turnId === current.turnId && (!accept || pending.allow),
      'APPROVAL_INVALID',
      'Invalid or expired host request',
      409,
    )
    this.rpc!.reply(pending.rpcId, { decision: accept ? 'accept' : 'decline' })
    this.approvals.delete(requestId)
    this.emit({ type: 'answered', threadId, requestId })
  }
  private onEvent({ method, id: rpcId, params }: RpcEvent) {
    const current = this.active
    const threadId = label(params.threadId)
    if (!current || current.threadId !== threadId) {
      if (rpcId != null) this.rpc?.reply(rpcId)
      return
    }
    const turnId = label(params.turnId)
    if (rpcId != null) {
      const command = method === 'item/commandExecution/requestApproval'
      const file = method === 'item/fileChange/requestApproval'
      if ((!file && !command) || !turnId || turnId !== current.turnId) {
        this.rpc?.reply(rpcId)
        return
      }
      const requestId = uid()
      const subject = command ? label(params.command) : this.changes.get(label(params.itemId))
      const details = [subject, label(params.reason), label(params.cwd), label(params.grantRoot)]
        .filter(Boolean)
        .join('\n')
      const allow =
        !!subject && details.length <= 16384 && !params.grantRoot && !params.networkApprovalContext
      this.approvals.set(requestId, { rpcId, turnId, allow })
      this.emit({
        type: 'approval',
        threadId,
        requestId,
        title: command ? '运行命令' : '文件修改',
        details: details.slice(0, 16384),
        allow,
      })
      return
    }
    if (method === 'turn/started' || method === 'turn/completed') {
      const value = turn.safeParse(params.turn)
      if (!value.success) return
      const { id, status } = value.data
      if (method === 'turn/completed') {
        this.endedTurns.add(id)
        if (current.turnId === id) delete current.turnId
        for (const [requestId, pending] of this.approvals)
          if (pending.turnId === id) {
            this.approvals.delete(requestId)
            this.emit({ type: 'answered', threadId, requestId })
          }
        this.changes.clear()
      } else current.turnId = id
      this.emit({ type: 'turn', threadId, turnId: id, status })
    } else if (method === 'item/agentMessage/delta') {
      this.emit({ type: 'text', threadId, text: label(params.delta).slice(0, 16384) })
    } else if (method === 'item/started' || method === 'item/completed') {
      const item = params.item as Record<string, unknown> | undefined
      if (!item) return
      const kind = label(item.type)
      if (kind === 'fileChange' && method === 'item/started' && Array.isArray(item.changes)) {
        this.changes.set(
          label(item.id),
          item.changes
            .map((c) => [label(c.path), label(c.diff)].join('\n'))
            .join('\n')
            .slice(0, 16385),
        )
      }
      if (['commandExecution', 'fileChange', 'mcpToolCall', 'webSearch'].includes(kind))
        this.emit({
          type: 'progress',
          threadId,
          text: kind + (method === 'item/started' ? ' · 进行中' : ' · 已结束'),
        })
    }
  }
  dispose() {
    this.listeners.clear()
    this.rpc?.close()
  }
}

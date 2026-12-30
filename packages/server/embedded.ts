import type { FastifyInstance } from 'fastify'
import { handoffs, type HandoffTask } from '../../integrations/handoff.ts'
import type { Engine } from '../core/engine.ts'
import { ensure } from '../contracts/index.ts'
import {
  embeddedAction,
  type EmbeddedAgentAdapter,
  type EmbeddedSession,
  type AgentEvent,
  type AgentSnapshot,
} from '../contracts/embedded.ts'

export function attachAgent(
  app: FastifyInstance,
  engine: Engine,
  adapter: EmbeddedAgentAdapter,
  publish: (event: AgentEvent) => void,
) {
  const events: AgentEvent[] = []
  const open = new Map<string, AgentEvent>()
  let session: EmbeddedSession | undefined,
    busy = false
  const unsubscribe = adapter.subscribe((event) => {
    if (event.type === 'disconnected') {
      session = undefined
      open.clear()
    }
    if (event.type === 'thread') {
      events.length = 0
      open.clear()
    }
    if (event.type === 'approval') open.set(event.requestId, event)
    else if (event.type === 'answered') open.delete(event.requestId)
    else {
      const last = events.at(-1)
      if (last?.type === 'text' && event.type === 'text' && last.text.length + event.text.length < 8192)
        last.text += event.text
      else events.push({ ...event })
      if (events.length > 100) events.shift()
    }
    publish(event)
  })
  const snapshot = (): AgentSnapshot => ({
    enabled: true,
    session,
    events: [...events, ...open.values()],
    threads: adapter.listThreads(),
  })
  app.get('/api/v1/agent', async () => ({ ok: true, value: snapshot() }))
  app.post('/api/v1/agent', async (req) => {
    const a = embeddedAction.parse(req.body)
    ensure(!busy, 'AGENT_BUSY', 'The previous request has not finished', 409)
    busy = true
    try {
      engine.ws.verify()
      if (a.action === 'start' || a.action === 'send') {
        const task = (await engine.run(
          'task_check',
          { taskId: a.taskId },
          { channel: 'browser', human: true },
        )) as HandoffTask
        const access = task.mode === 'implement' || task.mode === 'design' ? 'workspace-write' : 'read-only'
        if (a.action === 'start') session = await adapter.start(access)
        else {
          ensure(
            session?.access === access && a.threadId === session.threadId,
            'TASK_SCOPE',
            'Open a thread matching the task access mode',
            403,
          )
          const preview = handoffs.generic.render(task, a.note, { deepLink: false, skillDiscovery: false })
          await adapter.send(a.threadId, preview.text)
        }
      } else if (a.action === 'resume') session = await adapter.resume(a.threadId)
      else if (a.action === 'interrupt') await adapter.interrupt(a.threadId)
      else adapter.respond(a.threadId, a.requestId, a.accept)
      return { ok: true, value: snapshot() }
    } finally {
      busy = false
    }
  })
  return () => {
    unsubscribe()
    adapter.dispose()
  }
}

import { z } from 'zod'
import { id } from './index.ts'

export type AgentEvent =
  | { type: 'thread'; threadId: string; state: 'ready' | 'resumed'; lastTurn?: string }
  | { type: 'turn'; threadId: string; turnId: string; status: string }
  | { type: 'progress' | 'text'; threadId: string; text: string }
  | { type: 'approval'; threadId: string; requestId: string; title: string; details: string; allow: boolean }
  | { type: 'answered'; threadId: string; requestId: string }
  | { type: 'disconnected'; reason: string }

export type EmbeddedSession = { threadId: string; turnId?: string; access: 'read-only' | 'workspace-write' }
export interface EmbeddedAgentAdapter {
  listThreads(): string[]
  start(access: EmbeddedSession['access']): Promise<EmbeddedSession>
  resume(threadId: string): Promise<EmbeddedSession>
  send(threadId: string, text: string): Promise<void>
  interrupt(threadId: string): Promise<void>
  subscribe(listener: (event: AgentEvent) => void): () => void
  respond(threadId: string, requestId: string, accept: boolean): void
  dispose(): void
}

// No arbitrary method names, shell commands, working directories or protocol
// options can be forwarded from HTTP.
export const embeddedAction = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('start'), taskId: id }),
  z.strictObject({ action: z.literal('resume'), threadId: id }),
  z.strictObject({
    action: z.literal('send'),
    threadId: id,
    taskId: id,
    note: z.string().trim().min(1).max(16384),
  }),
  z.strictObject({ action: z.literal('interrupt'), threadId: id }),
  z.strictObject({ action: z.literal('respond'), threadId: id, requestId: id, accept: z.boolean() }),
])
export type EmbeddedRequest = z.infer<typeof embeddedAction>
export type AgentSnapshot = {
  enabled: boolean
  session?: EmbeddedSession
  events: AgentEvent[]
  threads: string[]
}

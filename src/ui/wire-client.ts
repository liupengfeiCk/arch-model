/**
 * Browser transport for `ArchModelWire`:
 *   - RPC calls (`getTree`, `getDiagram`, annotation & reply mutations) over `/arch-model`
 *   - Live SSE change subscription over `/api/arch-model/events`
 * @module dsh-harness-arch-model-bundle/ui/wire-client
 */

import type { ClientConnectionRpc } from '@deepseek-ai/dsh-client-connection/client'
import { parseLiveFramePayload } from '../dto/stream.ts'
import type {
  AddAnnotationRequest,
  ArchAnnotationStatus,
  ArchEdgeVerdict,
  ArchProposalApproveResult,
  ArchProposalSummary,
  ArchTree,
  Diagram,
  LiveFramePayload,
  ReplyAnnotationRequest,
  VoiceStatus,
  VoiceTranscribeRequest,
  VoiceTranscribeResult,
} from './types.ts'

export type { LiveFramePayload } from './types.ts'
export { LiveFrameContractError, parseLiveFramePayload } from '../dto/stream.ts'

export const ARCH_MODEL_CHANNEL = '/arch-model'
export const ARCH_MODEL_EVENTS_URL = '/api/arch-model/events'

export interface ArchTarget {
  readonly sessionId?: string
  readonly workspaceRoot?: string
}

export interface ArchWireResult<T> {
  readonly ok: boolean
  readonly value?: T
  readonly error?: { readonly code: string; readonly message: string }
}

export type AnnotationMutation =
  | { readonly operation: 'add'; readonly path: string; readonly input: AddAnnotationRequest; readonly proposalId?: string }
  | {
    readonly operation: 'reply'
    readonly path: string
    readonly id: string
    readonly input: ReplyAnnotationRequest
    readonly proposalId?: string
  }
  | {
    readonly operation: 'set-status'
    readonly path: string
    readonly id: string
    readonly status: ArchAnnotationStatus
    readonly proposalId?: string
  }
  | { readonly operation: 'delete'; readonly path: string; readonly id: string; readonly proposalId?: string }
  | { readonly operation: 'clear-resolved'; readonly path: string; readonly proposalId?: string }

export interface ArchModelWireClient {
  getTree(target: ArchTarget, signal?: AbortSignal, proposalId?: string): Promise<ArchWireResult<ArchTree>>
  getDiagram(target: ArchTarget, path: string, signal?: AbortSignal, proposalId?: string): Promise<ArchWireResult<Diagram>>
  mutateAnnotation(
    target: ArchTarget,
    mutation: AnnotationMutation,
    signal?: AbortSignal,
  ): Promise<ArchWireResult<Diagram>>
  addAnnotation(
    target: ArchTarget,
    path: string,
    input: AddAnnotationRequest,
    signal?: AbortSignal,
    proposalId?: string,
  ): Promise<ArchWireResult<Diagram>>
  replyAnnotation(
    target: ArchTarget,
    path: string,
    id: string,
    input: ReplyAnnotationRequest,
    signal?: AbortSignal,
    proposalId?: string,
  ): Promise<ArchWireResult<Diagram>>
  setAnnotationStatus(
    target: ArchTarget,
    path: string,
    id: string,
    status: ArchAnnotationStatus,
    signal?: AbortSignal,
    proposalId?: string,
  ): Promise<ArchWireResult<Diagram>>
  deleteAnnotation(
    target: ArchTarget,
    path: string,
    id: string,
    signal?: AbortSignal,
    proposalId?: string,
  ): Promise<ArchWireResult<Diagram>>
  clearResolvedAnnotations(
    target: ArchTarget,
    path: string,
    signal?: AbortSignal,
    proposalId?: string,
  ): Promise<ArchWireResult<Diagram>>
  setEdgeVerdict(
    target: ArchTarget,
    proposalId: string,
    edgeId: string,
    verdict: ArchEdgeVerdict,
    signal?: AbortSignal,
  ): Promise<ArchWireResult<ArchProposalSummary>>
  approveProposal(
    target: ArchTarget,
    proposalId: string,
    signal?: AbortSignal,
  ): Promise<ArchWireResult<ArchProposalApproveResult>>
  discardProposal(
    target: ArchTarget,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<ArchWireResult<{ readonly discarded: boolean }>>
  getVoiceStatus?(signal?: AbortSignal): Promise<ArchWireResult<VoiceStatus>>
  transcribeAudio?(
    request: VoiceTranscribeRequest,
    signal?: AbortSignal,
  ): Promise<ArchWireResult<VoiceTranscribeResult>>
  subscribeChanges(
    target: ArchTarget,
    callbacks: {
      readonly onTree?: (tree: ArchTree) => void
      readonly onFrame?: (frame: LiveFramePayload) => void
      readonly onError?: (message: string) => void
      readonly onStatus?: (connected: boolean) => void
    },
    proposalId?: string | null,
  ): ArchModelSubscription
}

/** Callable unsubscribe handle that can rebind selection without closing the view. */
export type ArchModelSubscription = (() => void) & {
  readonly rebind: (proposalId?: string | null) => void
}

function annotationMutationRequest(mutation: AnnotationMutation): {
  readonly endpoint: string
  readonly payload: Record<string, unknown>
} {
  const proposalPart = mutation.proposalId !== undefined ? { proposalId: mutation.proposalId } : {}
  switch (mutation.operation) {
    case 'add':
      return {
        endpoint: 'addAnnotation',
        payload: { path: mutation.path, ...mutation.input, ...proposalPart },
      }
    case 'reply':
      return {
        endpoint: 'replyAnnotation',
        payload: { path: mutation.path, id: mutation.id, ...mutation.input, ...proposalPart },
      }
    case 'set-status':
      return {
        endpoint: 'setAnnotationStatus',
        payload: { path: mutation.path, id: mutation.id, status: mutation.status, ...proposalPart },
      }
    case 'delete':
      return {
        endpoint: 'deleteAnnotation',
        payload: { path: mutation.path, id: mutation.id, ...proposalPart },
      }
    case 'clear-resolved':
      return {
        endpoint: 'clearResolvedAnnotations',
        payload: { path: mutation.path, ...proposalPart },
      }
  }
}

export function createArchModelWireClient(rpc: ClientConnectionRpc): ArchModelWireClient {
  const submitAnnotationMutation = async (
    target: ArchTarget,
    mutation: AnnotationMutation,
    signal?: AbortSignal,
  ): Promise<ArchWireResult<Diagram>> => {
    const { endpoint, payload } = annotationMutationRequest(mutation)
    const res = await rpc.call(ARCH_MODEL_CHANNEL, endpoint, { ...target, ...payload }, signal)
    if (!res.ok) return { ok: false, error: res.error }
    return { ok: true, value: res.value as Diagram }
  }

  return {
    async getTree(target, signal, proposalId) {
      const payload = proposalId !== undefined ? { ...target, proposalId } : target
      const res = await rpc.call(ARCH_MODEL_CHANNEL, 'getTree', payload, signal)
      if (!res.ok) return { ok: false, error: res.error }
      return { ok: true, value: res.value as ArchTree }
    },

    async getDiagram(target, path, signal, proposalId) {
      const payload = proposalId !== undefined ? { ...target, path, proposalId } : { ...target, path }
      const res = await rpc.call(ARCH_MODEL_CHANNEL, 'getDiagram', payload, signal)
      if (!res.ok) return { ok: false, error: res.error }
      return { ok: true, value: res.value as Diagram }
    },

    async mutateAnnotation(target, mutation, signal) {
      return await submitAnnotationMutation(target, mutation, signal)
    },

    async addAnnotation(target, path, input, signal, proposalId) {
      return await submitAnnotationMutation(target, { operation: 'add', path, input, ...(proposalId !== undefined ? { proposalId } : {}) }, signal)
    },

    async replyAnnotation(target, path, id, input, signal, proposalId) {
      return await submitAnnotationMutation(
        target,
        { operation: 'reply', path, id, input, ...(proposalId !== undefined ? { proposalId } : {}) },
        signal,
      )
    },

    async setAnnotationStatus(target, path, id, status, signal, proposalId) {
      return await submitAnnotationMutation(
        target,
        { operation: 'set-status', path, id, status, ...(proposalId !== undefined ? { proposalId } : {}) },
        signal,
      )
    },

    async deleteAnnotation(target, path, id, signal, proposalId) {
      return await submitAnnotationMutation(target, { operation: 'delete', path, id, ...(proposalId !== undefined ? { proposalId } : {}) }, signal)
    },

    async clearResolvedAnnotations(target, path, signal, proposalId) {
      return await submitAnnotationMutation(target, { operation: 'clear-resolved', path, ...(proposalId !== undefined ? { proposalId } : {}) }, signal)
    },

    async setEdgeVerdict(target, proposalId, edgeId, verdict, signal) {
      const res = await rpc.call(ARCH_MODEL_CHANNEL, 'setEdgeVerdict', { ...target, proposalId, edgeId, verdict }, signal)
      if (!res.ok) return { ok: false, error: res.error }
      return { ok: true, value: res.value as ArchProposalSummary }
    },

    async approveProposal(target, proposalId, signal) {
      const res = await rpc.call(ARCH_MODEL_CHANNEL, 'approveProposal', { ...target, proposalId }, signal)
      if (!res.ok) return { ok: false, error: res.error }
      return { ok: true, value: res.value as ArchProposalApproveResult }
    },

    async discardProposal(target, proposalId, signal) {
      const payload = proposalId !== undefined ? { ...target, proposalId } : target
      const res = await rpc.call(ARCH_MODEL_CHANNEL, 'discardProposal', payload, signal)
      if (!res.ok) return { ok: false, error: res.error }
      return { ok: true, value: res.value as { readonly discarded: boolean } }
    },

    async getVoiceStatus(signal) {
      const res = await rpc.call(ARCH_MODEL_CHANNEL, 'getVoiceStatus', {}, signal)
      if (!res.ok) return { ok: false, error: res.error }
      return { ok: true, value: res.value as VoiceStatus }
    },

    async transcribeAudio(request, signal) {
      const res = await rpc.call(ARCH_MODEL_CHANNEL, 'transcribeAudio', request, signal)
      if (!res.ok) return { ok: false, error: res.error }
      return { ok: true, value: res.value as VoiceTranscribeResult }
    },

    subscribeChanges(target, callbacks, proposalId) {
      if (typeof EventSource === 'undefined') {
        callbacks.onStatus?.(false)
        const noop = (() => {}) as ArchModelSubscription
        Object.defineProperty(noop, 'rebind', { value: () => {}, enumerable: false })
        return noop
      }

      let closed = false
      let currentProposalId = proposalId ?? undefined
      let source: EventSource | undefined

      const buildUrl = (pid: string | undefined): string => {
        const params = new URLSearchParams()
        if (target.workspaceRoot !== undefined && target.workspaceRoot.length > 0) {
          params.set('workspaceRoot', target.workspaceRoot)
        }
        if (target.sessionId !== undefined && target.sessionId.length > 0) {
          params.set('sessionId', target.sessionId)
        }
        if (pid !== undefined && pid.trim().length > 0) {
          params.set('proposalId', pid.trim())
        }
        return `${ARCH_MODEL_EVENTS_URL}?${params.toString()}`
      }

      const openSource = (pid: string | undefined): void => {
        if (closed) return
        const next = new EventSource(buildUrl(pid), { withCredentials: true })
        const handleFrame = (raw: Event): void => {
          if (source !== next || closed) return
          const data = (raw as MessageEvent).data
          if (typeof data !== 'string') return
          try {
            const frame = parseLiveFramePayload(JSON.parse(data))
            callbacks.onFrame?.(frame)
            switch (frame.type) {
              case 'ready':
              case 'changed':
                callbacks.onTree?.(frame.tree)
                break
              case 'error':
                callbacks.onError?.(frame.error.message)
                break
              case 'heartbeat':
                break
            }
          } catch {
            // Reject malformed/partial frames without falling back to legacy
            // optional-field parsing or dispatching partial callbacks.
          }
        }

        next.addEventListener('open', () => {
          if (source === next && !closed) callbacks.onStatus?.(true)
        })
        next.addEventListener('ready', handleFrame as EventListener)
        next.addEventListener('changed', handleFrame as EventListener)
        next.addEventListener('heartbeat', handleFrame as EventListener)
        // The endpoint uses a custom `error` event for classified error frames;
        // EventSource also fires `error` for transport failures.
        next.addEventListener('error', (raw: Event) => {
          if (source !== next || closed) return
          if (typeof (raw as MessageEvent).data === 'string') {
            handleFrame(raw)
            return
          }
          callbacks.onStatus?.(false)
        })
        source = next
      }

      const unsubscribe = (() => {
        if (closed) return
        closed = true
        source?.close()
        source = undefined
        callbacks.onStatus?.(false)
      }) as ArchModelSubscription
      Object.defineProperty(unsubscribe, 'rebind', {
        value: (nextProposalId?: string | null) => {
          if (closed) return
          const normalized = nextProposalId ?? undefined
          if (normalized === currentProposalId) return
          currentProposalId = normalized
          const previous = source
          openSource(currentProposalId)
          // Open the replacement before releasing the old channel so the
          // server-side shared watcher reference never drops to zero.
          previous?.close()
        },
        enumerable: false,
      })
      openSource(currentProposalId)
      return unsubscribe
    },
  }
}

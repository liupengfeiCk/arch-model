/**
 * Browser transport for `ArchModelWire`:
 *   - RPC calls (`getTree`, `getDiagram`, annotation & reply mutations) over `/arch-model`
 *   - Live SSE change subscription over `/api/arch-model/events`
 * @module dsh-harness-arch-model-bundle/ui/wire-client
 */

import type { ClientConnectionRpc } from '@deepseek-ai/dsh-client-connection/client'
import type {
  AddAnnotationRequest,
  ArchAnnotationStatus,
  ArchTree,
  Diagram,
  ReplyAnnotationRequest,
} from './types.ts'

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
  | { readonly operation: 'add'; readonly path: string; readonly input: AddAnnotationRequest }
  | {
    readonly operation: 'reply'
    readonly path: string
    readonly id: string
    readonly input: ReplyAnnotationRequest
  }
  | {
    readonly operation: 'set-status'
    readonly path: string
    readonly id: string
    readonly status: ArchAnnotationStatus
  }
  | { readonly operation: 'delete'; readonly path: string; readonly id: string }
  | { readonly operation: 'clear-resolved'; readonly path: string }

export interface ArchModelWireClient {
  getTree(target: ArchTarget, signal?: AbortSignal): Promise<ArchWireResult<ArchTree>>
  getDiagram(target: ArchTarget, path: string, signal?: AbortSignal): Promise<ArchWireResult<Diagram>>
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
  ): Promise<ArchWireResult<Diagram>>
  replyAnnotation(
    target: ArchTarget,
    path: string,
    id: string,
    input: ReplyAnnotationRequest,
    signal?: AbortSignal,
  ): Promise<ArchWireResult<Diagram>>
  setAnnotationStatus(
    target: ArchTarget,
    path: string,
    id: string,
    status: ArchAnnotationStatus,
    signal?: AbortSignal,
  ): Promise<ArchWireResult<Diagram>>
  deleteAnnotation(
    target: ArchTarget,
    path: string,
    id: string,
    signal?: AbortSignal,
  ): Promise<ArchWireResult<Diagram>>
  clearResolvedAnnotations(
    target: ArchTarget,
    path: string,
    signal?: AbortSignal,
  ): Promise<ArchWireResult<Diagram>>
  subscribeChanges(
    target: ArchTarget,
    callbacks: {
      readonly onTree: (tree: ArchTree) => void
      readonly onError?: (message: string) => void
      readonly onStatus?: (connected: boolean) => void
    },
  ): () => void
}

function annotationMutationRequest(mutation: AnnotationMutation): {
  readonly endpoint: string
  readonly payload: Record<string, unknown>
} {
  switch (mutation.operation) {
    case 'add':
      return {
        endpoint: 'addAnnotation',
        payload: { path: mutation.path, ...mutation.input },
      }
    case 'reply':
      return {
        endpoint: 'replyAnnotation',
        payload: { path: mutation.path, id: mutation.id, ...mutation.input },
      }
    case 'set-status':
      return {
        endpoint: 'setAnnotationStatus',
        payload: { path: mutation.path, id: mutation.id, status: mutation.status },
      }
    case 'delete':
      return {
        endpoint: 'deleteAnnotation',
        payload: { path: mutation.path, id: mutation.id },
      }
    case 'clear-resolved':
      return {
        endpoint: 'clearResolvedAnnotations',
        payload: { path: mutation.path },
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
    async getTree(target, signal) {
      const res = await rpc.call(ARCH_MODEL_CHANNEL, 'getTree', target, signal)
      if (!res.ok) return { ok: false, error: res.error }
      return { ok: true, value: res.value as ArchTree }
    },

    async getDiagram(target, path, signal) {
      const res = await rpc.call(ARCH_MODEL_CHANNEL, 'getDiagram', { ...target, path }, signal)
      if (!res.ok) return { ok: false, error: res.error }
      return { ok: true, value: res.value as Diagram }
    },

    async mutateAnnotation(target, mutation, signal) {
      return await submitAnnotationMutation(target, mutation, signal)
    },

    async addAnnotation(target, path, input, signal) {
      return await submitAnnotationMutation(target, { operation: 'add', path, input }, signal)
    },

    async replyAnnotation(target, path, id, input, signal) {
      return await submitAnnotationMutation(
        target,
        { operation: 'reply', path, id, input },
        signal,
      )
    },

    async setAnnotationStatus(target, path, id, status, signal) {
      return await submitAnnotationMutation(
        target,
        { operation: 'set-status', path, id, status },
        signal,
      )
    },

    async deleteAnnotation(target, path, id, signal) {
      return await submitAnnotationMutation(target, { operation: 'delete', path, id }, signal)
    },

    async clearResolvedAnnotations(target, path, signal) {
      return await submitAnnotationMutation(target, { operation: 'clear-resolved', path }, signal)
    },

    subscribeChanges(target, callbacks) {
      if (typeof EventSource === 'undefined') {
        callbacks.onStatus?.(false)
        return () => {}
      }

      const params = new URLSearchParams()
      if (target.workspaceRoot !== undefined && target.workspaceRoot.length > 0) {
        params.set('workspaceRoot', target.workspaceRoot)
      }
      if (target.sessionId !== undefined && target.sessionId.length > 0) {
        params.set('sessionId', target.sessionId)
      }

      const url = `${ARCH_MODEL_EVENTS_URL}?${params.toString()}`
      const source = new EventSource(url, { withCredentials: true })

      const handleEvent = (raw: MessageEvent): void => {
        try {
          const parsed = JSON.parse(String(raw.data)) as {
            tree?: ArchTree
            error?: { code?: string; message?: string }
          }
          if (parsed.tree !== undefined) {
            callbacks.onTree(parsed.tree)
          } else if (typeof parsed.error?.message === 'string') {
            callbacks.onError?.(parsed.error.message)
          }
        } catch {
          // Ignore malformed keepalive or partial frames.
        }
      }

      source.addEventListener('open', () => {
        callbacks.onStatus?.(true)
      })
      source.addEventListener('error', () => {
        callbacks.onStatus?.(false)
      })
      source.addEventListener('ready', handleEvent as EventListener)
      source.addEventListener('changed', handleEvent as EventListener)

      return () => {
        source.close()
        callbacks.onStatus?.(false)
      }
    },
  }
}

/**
 * Real-time view stream deep module.
 *
 * Binds one workspace target plus the active candidate selection to a shared
 * `WorkspaceStore` watcher and pushes ready / changed / heartbeat / error
 * frames through `ViewQuery`. Candidate fallback stays in the query/overlay
 * chain: the stream only forwards the selected tree and its invalid/cleared
 * markers. Re-selecting a candidate keeps the same shared watcher reference;
 * closing or switching workspaces releases it.
 *
 * Mirrors `ViewStream` in `.arch/arch-model/impl/protocol/class-boundary.mmd`
 * and the flow in `.arch/arch-model/impl/live/seq-stream.mmd`.
 *
 * @module dsh-harness-arch-model-bundle/view-stream
 */

import {
  ArchAmbiguityError,
  ArchNoWorkspaceError,
} from './types.ts'
import type {
  LiveFrameError,
  LiveFramePayload,
  LiveFrameType,
} from './dto/stream.ts'
import type { ViewQueryOperations } from './view-query.ts'
import type { WorkspaceStore, WorkspaceTarget } from './workspace-store.ts'

export type ViewStreamFrameType = LiveFrameType
export type ViewStreamErrorPayload = LiveFrameError
/** Payload pushed over one live selection stream; shared strict wire DTO. */
export type ViewStreamFrame = LiveFramePayload

export interface ViewStreamOpenOptions {
  readonly proposalId?: string
  readonly heartbeatMs?: number
  readonly signal?: AbortSignal
  readonly onFrame: (frame: ViewStreamFrame) => void
}

export interface ViewStreamSubscription {
  /** Switch candidate selection without dropping the shared watcher reference. */
  rebind(proposalId?: string): Promise<void>
  /** Release this stream's watcher reference, heartbeat and pending queries. */
  close(): void
}

const DEFAULT_HEARTBEAT_MS = 25_000

function normalizeSelection(proposalId: string | undefined): string | undefined {
  if (proposalId === undefined) return undefined
  const trimmed = proposalId.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function errorPayload(error: unknown): ViewStreamErrorPayload {
  if (error instanceof ArchAmbiguityError) {
    return { code: 'ambiguous', message: error.message }
  }
  return {
    code: 'read-failed',
    message: error instanceof Error ? error.message : String(error),
  }
}

/**
 * Owns live selection channels over shared `WorkspaceStore` watchers.
 * It delegates all query, candidate fallback and watcher-rebuild semantics.
 */
export class ViewStream {
  private readonly store: WorkspaceStore
  private readonly query: ViewQueryOperations

  constructor(store: WorkspaceStore, query: ViewQueryOperations) {
    this.store = store
    this.query = query
  }

  /**
   * Resolve the target, acquire its shared watcher and push the initial frame.
   * Entry errors (no workspace/ambiguity) reject before a stream is returned;
   * query errors after subscription become error frames.
   */
  async open(
    target: WorkspaceTarget,
    options: ViewStreamOpenOptions,
  ): Promise<ViewStreamSubscription> {
    const workspaceRoot = await this.store.resolveWorkspaceRoot(target, options.signal)
    if (workspaceRoot === undefined) {
      throw new ArchNoWorkspaceError()
    }
    if (options.signal?.aborted) {
      return { rebind: async () => {}, close: () => {} }
    }

    let closed = false
    let generation = 0
    let proposalId = normalizeSelection(options.proposalId)
    const heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS
    let heartbeatTimer: ReturnType<typeof setInterval> | undefined
    let stopWatch: (() => void) | undefined
    let awaitingReady = true
    let pendingChange = false
    let lastCandidateInvalid = false
    let lastCandidateCleared = false

    const emit = (frame: ViewStreamFrame): void => {
      if (closed) return
      try {
        options.onFrame(frame)
      } catch {
        // Isolate subscriber callback failures from the stream lifecycle.
      }
    }

    const startHeartbeat = (): void => {
      if (closed || heartbeatTimer !== undefined) return
      heartbeatTimer = setInterval(() => {
        emit({
          type: 'heartbeat',
          proposalId: proposalId ?? null,
          tree: null,
          candidateInvalid: lastCandidateInvalid,
          candidateCleared: lastCandidateCleared,
          error: null,
          timestamp: Date.now(),
        })
      }, heartbeatMs)
    }

    const pushSelection = async (type: 'ready' | 'changed'): Promise<void> => {
      const ticket = ++generation
      try {
        const tree = await this.query.getTree(
          { workspaceRoot },
          proposalId,
          options.signal,
        )
        if (closed || ticket !== generation) return
        lastCandidateInvalid = tree.candidateInvalid === true
        lastCandidateCleared = tree.candidateCleared === true
        emit({
          type,
          proposalId: proposalId ?? null,
          tree,
          candidateInvalid: lastCandidateInvalid,
          candidateCleared: lastCandidateCleared,
          error: null,
          timestamp: Date.now(),
        })
        startHeartbeat()
      } catch (error) {
        if (closed || ticket !== generation) return
        emit({
          type: 'error',
          proposalId: proposalId ?? null,
          tree: null,
          candidateInvalid: lastCandidateInvalid,
          candidateCleared: lastCandidateCleared,
          error: errorPayload(error),
          timestamp: Date.now(),
        })
      }
    }

    const close = (): void => {
      if (closed) return
      closed = true
      generation += 1
      if (heartbeatTimer !== undefined) {
        clearInterval(heartbeatTimer)
        heartbeatTimer = undefined
      }
      const release = stopWatch
      stopWatch = undefined
      release?.()
      options.signal?.removeEventListener('abort', close)
    }

    // Subscribe before the initial query so edits during the first read are
    // observed by the next query rather than lost.
    stopWatch = this.store.watch(workspaceRoot, () => {
      if (awaitingReady) {
        pendingChange = true
        return
      }
      void pushSelection('changed')
    })
    options.signal?.addEventListener('abort', close, { once: true })

    await pushSelection('ready')
    awaitingReady = false
    if (pendingChange && !closed) {
      pendingChange = false
      void pushSelection('changed')
    }
    if (closed) {
      return { rebind: async () => {}, close: () => {} }
    }

    return {
      rebind: async (nextProposalId?: string): Promise<void> => {
        if (closed) return
        proposalId = normalizeSelection(nextProposalId)
        lastCandidateInvalid = false
        lastCandidateCleared = false
        awaitingReady = true
        // Invalidate any in-flight old-selection query and push the same
        // ready-frame shape for the new selection; the shared watcher stays put.
        await pushSelection('ready')
        awaitingReady = false
        if (pendingChange && !closed) {
          pendingChange = false
          void pushSelection('changed')
        }
      },
      close,
    }
  }
}

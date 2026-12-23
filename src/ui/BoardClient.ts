/**
 * BoardClient: UI-facing owner of tree/diagram queries, annotation/proposal
 * mutations and the live change subscription. It only consumes server-provided
 * proposal/candidate markers and never writes diagram source directly.
 * @module dsh-harness-arch-model-bundle/ui/BoardClient
 */

import type { ClientConnectionRpc } from '@deepseek-ai/dsh-client-connection/client'
import {
  createArchModelWireClient,
  type AnnotationMutation,
  type ArchModelSubscription,
  type ArchModelWireClient,
  type ArchTarget,
  type ArchWireResult,
} from './wire-client.ts'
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
import type { ArchModelLocaleKey } from './locales.ts'

export interface BoardInteractionContext {
  readonly translate: (key: ArchModelLocaleKey) => string
  readonly showNotice: (message: string) => void
}

export interface BoardActionOptions<T> {
  readonly context: BoardInteractionContext
  readonly signal?: AbortSignal | undefined
  readonly onSuccess?: ((value: T) => void | Promise<void>) | undefined
  readonly refreshTree?: ((value: T) => void | Promise<void>) | undefined
  readonly onSettled?: (() => void) | undefined
}

export type SessionPromptSender = (
  sessionId: string,
  prompt: string,
  submit?: boolean,
) => Promise<boolean>

/**
 * Unified session-send interaction rule: deliver through the injected sender,
 * otherwise copy the prompt to the clipboard and keep board state unchanged.
 */
export async function sendSessionPromptWithFallback(
  sendToSession: SessionPromptSender | undefined,
  sessionId: string,
  prompt: string,
  showNotice: (message: string) => void,
  sentNotice: string,
  copiedNotice: string,
): Promise<void> {
  let delivered = false
  if (sendToSession !== undefined) {
    try {
      delivered = await sendToSession(sessionId, prompt, true)
    } catch {
      delivered = false
    }
  }
  if (delivered) {
    showNotice(sentNotice)
    return
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(prompt)
    } catch {
      // Ignore clipboard denial.
    }
  }
  showNotice(copiedNotice)
}

/**
 * Archive is only valid for an approved proposal with zero remaining
 * convergence differences; every other end/discard intent stays a discard.
 */
export function proposalEndAction(proposal: ArchProposalSummary | null): 'archive' | 'discard' {
  if (proposal === null || proposal.status !== 'approved') return 'discard'
  const remaining = proposal.modifiedDiagrams.length
    + proposal.addedDiagrams.length
    + proposal.deletedDiagrams.length
  return remaining === 0 ? 'archive' : 'discard'
}

export class BoardClient implements ArchModelWireClient {
  private readonly impl: ArchModelWireClient

  constructor(rpc: ClientConnectionRpc) {
    this.impl = createArchModelWireClient(rpc)
  }

  private async runAction<T>(
    request: () => Promise<ArchWireResult<T>>,
    failureKey: 'review.saveError' | 'evolve.actionError',
    options: BoardActionOptions<T>,
  ): Promise<boolean> {
    try {
      const res = await request()
      if (!res.ok || res.value === undefined) {
        options.context.showNotice(
          `${options.context.translate(failureKey)}${res.error?.message ?? 'Unknown error'}`,
        )
        return false
      }
      await options.onSuccess?.(res.value)
      await options.refreshTree?.(res.value)
      return true
    } catch (err) {
      options.context.showNotice(
        `${options.context.translate(failureKey)}${err instanceof Error ? err.message : String(err)}`,
      )
      return false
    } finally {
      options.onSettled?.()
    }
  }

  async runAnnotationAction(
    target: ArchTarget,
    mutation: AnnotationMutation,
    options: BoardActionOptions<Diagram>,
  ): Promise<boolean> {
    return await this.runAction(
      () => this.mutateAnnotation(target, mutation, options.signal),
      'review.saveError',
      options,
    )
  }

  async runSetEdgeVerdictAction(
    target: ArchTarget,
    proposalId: string,
    edgeId: string,
    verdict: ArchEdgeVerdict,
    options: BoardActionOptions<ArchProposalSummary>,
  ): Promise<boolean> {
    return await this.runAction(
      () => this.setEdgeVerdict(target, proposalId, edgeId, verdict, options.signal),
      'evolve.actionError',
      options,
    )
  }

  async runApproveProposalAction(
    target: ArchTarget,
    proposalId: string,
    options: BoardActionOptions<ArchProposalApproveResult>,
  ): Promise<boolean> {
    return await this.runAction(
      () => this.approveProposal(target, proposalId, options.signal),
      'evolve.actionError',
      options,
    )
  }

  async runDiscardProposalAction(
    target: ArchTarget,
    proposalId: string | undefined,
    options: BoardActionOptions<{ readonly discarded: boolean }>,
  ): Promise<boolean> {
    return await this.runAction(
      () => this.discardProposal(target, proposalId, options.signal),
      'evolve.actionError',
      options,
    )
  }

  getTree(target: ArchTarget, signal?: AbortSignal, proposalId?: string): Promise<ArchWireResult<ArchTree>> {
    return this.impl.getTree(target, signal, proposalId)
  }

  getDiagram(target: ArchTarget, path: string, signal?: AbortSignal, proposalId?: string): Promise<ArchWireResult<Diagram>> {
    return this.impl.getDiagram(target, path, signal, proposalId)
  }

  mutateAnnotation(
    target: ArchTarget,
    mutation: AnnotationMutation,
    signal?: AbortSignal,
  ): Promise<ArchWireResult<Diagram>> {
    return this.impl.mutateAnnotation(target, mutation, signal)
  }

  addAnnotation(
    target: ArchTarget,
    path: string,
    input: AddAnnotationRequest,
    signal?: AbortSignal,
    proposalId?: string,
  ): Promise<ArchWireResult<Diagram>> {
    return this.impl.addAnnotation(target, path, input, signal, proposalId)
  }

  replyAnnotation(
    target: ArchTarget,
    path: string,
    id: string,
    input: ReplyAnnotationRequest,
    signal?: AbortSignal,
    proposalId?: string,
  ): Promise<ArchWireResult<Diagram>> {
    return this.impl.replyAnnotation(target, path, id, input, signal, proposalId)
  }

  setAnnotationStatus(
    target: ArchTarget,
    path: string,
    id: string,
    status: ArchAnnotationStatus,
    signal?: AbortSignal,
    proposalId?: string,
  ): Promise<ArchWireResult<Diagram>> {
    return this.impl.setAnnotationStatus(target, path, id, status, signal, proposalId)
  }

  deleteAnnotation(
    target: ArchTarget,
    path: string,
    id: string,
    signal?: AbortSignal,
    proposalId?: string,
  ): Promise<ArchWireResult<Diagram>> {
    return this.impl.deleteAnnotation(target, path, id, signal, proposalId)
  }

  clearResolvedAnnotations(
    target: ArchTarget,
    path: string,
    signal?: AbortSignal,
    proposalId?: string,
  ): Promise<ArchWireResult<Diagram>> {
    return this.impl.clearResolvedAnnotations(target, path, signal, proposalId)
  }

  setEdgeVerdict(
    target: ArchTarget,
    proposalId: string,
    edgeId: string,
    verdict: ArchEdgeVerdict,
    signal?: AbortSignal,
  ): Promise<ArchWireResult<ArchProposalSummary>> {
    return this.impl.setEdgeVerdict(target, proposalId, edgeId, verdict, signal)
  }

  approveProposal(
    target: ArchTarget,
    proposalId: string,
    signal?: AbortSignal,
  ): Promise<ArchWireResult<ArchProposalApproveResult>> {
    return this.impl.approveProposal(target, proposalId, signal)
  }

  discardProposal(
    target: ArchTarget,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<ArchWireResult<{ readonly discarded: boolean }>> {
    return this.impl.discardProposal(target, proposalId, signal)
  }

  getVoiceStatus(signal?: AbortSignal): Promise<ArchWireResult<VoiceStatus>> {
    return this.impl.getVoiceStatus
      ? this.impl.getVoiceStatus(signal)
      : Promise.resolve({
          ok: true,
          value: {
            hostSpeechAvailable: false,
            hostSpeechProviders: [],
            customAsrConfigured: false,
            defaultCustomModel: 'whisper-1',
          },
        })
  }

  transcribeAudio(
    request: VoiceTranscribeRequest,
    signal?: AbortSignal,
  ): Promise<ArchWireResult<VoiceTranscribeResult>> {
    return this.impl.transcribeAudio
      ? this.impl.transcribeAudio(request, signal)
      : Promise.resolve({
          ok: false,
          error: { code: 'voice-unconfigured', message: 'Voice transport unavailable.' },
        })
  }

  subscribeChanges(
    target: ArchTarget,
    callbacks: {
      readonly onTree?: (tree: ArchTree) => void
      readonly onFrame?: (frame: LiveFramePayload) => void
      readonly onError?: (message: string) => void
      readonly onStatus?: (connected: boolean) => void
    },
    proposalId?: string | null,
  ): ArchModelSubscription {
    return this.impl.subscribeChanges(target, callbacks, proposalId)
  }
}

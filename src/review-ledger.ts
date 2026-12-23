/**
 * Review annotation ledger deep module.
 *
 * Owns annotation parsing, open-count reads and the five annotation writeback
 * operations for both formal diagrams and candidate proposal overlays.
 * Callers receive committed `Diagram` projections; annotation line codecs,
 * author/target normalization and cascade rules stay inside this module.
 *
 * Mirrors `ReviewLedger` in `.arch/arch-model/impl/protocol/class-boundary.mmd`
 * and the writeback flow in `.arch/arch-model/impl/seq-annotation-writeback.mmd`.
 *
 * @module dsh-harness-arch-model-bundle/review-ledger
 */

import {
  appendAnnotationToMermaid,
  appendReplyToMermaid,
  clearResolvedAnnotationsFromMermaid,
  countOpenAnnotations,
  deleteAnnotationFromMermaid,
  parseAnnotations,
  setAnnotationStatusInMermaid,
  type AddAnnotationInput,
  type ArchAnnotation,
  type ArchAnnotationStatus,
  type ReplyAnnotationInput,
} from './annotations.ts'
import { ProposalOverlay } from './proposal-overlay.ts'
import {
  ArchNoWorkspaceError,
  inferDiagramKind,
  type Diagram,
} from './types.ts'
import type { WorkspaceStore, WorkspaceTarget } from './workspace-store.ts'

export type {
  AddAnnotationInput,
  ArchAnnotation,
  ArchAnnotationKind,
  ArchAnnotationReply,
  ArchAnnotationStatus,
  ReplyAnnotationInput,
} from './annotations.ts'

export interface ReviewReadPort {
  countOpen(mermaid: string): number
  readAnnotations(mermaid: string): readonly ArchAnnotation[]
}

export type ReviewMutation =
  | { readonly operation: 'add'; readonly input: AddAnnotationInput }
  | {
    readonly operation: 'reply'
    readonly annotationId: string
    readonly input: ReplyAnnotationInput
  }
  | {
    readonly operation: 'set-status'
    readonly annotationId: string
    readonly status: ArchAnnotationStatus
  }
  | { readonly operation: 'delete'; readonly annotationId: string }
  | { readonly operation: 'clear-resolved' }

export interface ReviewWriteOperations {
  addAnnotation(
    target: WorkspaceTarget,
    relativePath: string,
    input: AddAnnotationInput,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram>
  replyAnnotation(
    target: WorkspaceTarget,
    relativePath: string,
    annotationId: string,
    input: ReplyAnnotationInput,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram>
  setAnnotationStatus(
    target: WorkspaceTarget,
    relativePath: string,
    annotationId: string,
    status: ArchAnnotationStatus,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram>
  deleteAnnotation(
    target: WorkspaceTarget,
    relativePath: string,
    annotationId: string,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram>
  clearResolvedAnnotations(
    target: WorkspaceTarget,
    relativePath: string,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram>
}

function applyReviewMutation(
  current: string,
  mutation: ReviewMutation,
): { readonly mermaid: string; readonly changed: boolean } {
  switch (mutation.operation) {
    case 'add': {
      const { mermaid } = appendAnnotationToMermaid(current, mutation.input)
      return { mermaid, changed: mermaid !== current }
    }
    case 'reply': {
      const { mermaid, found } = appendReplyToMermaid(current, mutation.annotationId, mutation.input)
      return { mermaid, changed: found && mermaid !== current }
    }
    case 'set-status': {
      const { mermaid, found } = setAnnotationStatusInMermaid(
        current,
        mutation.annotationId,
        mutation.status,
      )
      return { mermaid, changed: found && mermaid !== current }
    }
    case 'delete': {
      const { mermaid, found } = deleteAnnotationFromMermaid(current, mutation.annotationId)
      return { mermaid, changed: found && mermaid !== current }
    }
    case 'clear-resolved': {
      const { mermaid, removedCount } = clearResolvedAnnotationsFromMermaid(current)
      return { mermaid, changed: removedCount > 0 && mermaid !== current }
    }
  }
}

/**
 * Review annotation read/write ledger. It composes `WorkspaceStore` for formal
 * diagrams and `ProposalOverlay` for strict candidate writeback.
 */
export class ReviewLedger implements ReviewReadPort {
  private readonly store: WorkspaceStore
  private readonly overlay: ProposalOverlay

  constructor(
    store: WorkspaceStore,
    overlay?: ProposalOverlay,
  ) {
    this.store = store
    this.overlay = overlay ?? new ProposalOverlay(store, {
      countOpen: (mermaid) => this.countOpen(mermaid),
    })
  }

  countOpen(mermaid: string): number {
    return countOpenAnnotations(mermaid)
  }

  readAnnotations(mermaid: string): readonly ArchAnnotation[] {
    return parseAnnotations(mermaid)
  }

  private async resolveWorkspaceRoot(
    target: string | WorkspaceTarget,
    signal?: AbortSignal,
  ): Promise<string> {
    if (typeof target === 'string') return target
    const workspaceRoot = await this.store.resolveWorkspaceRoot(target, signal)
    if (workspaceRoot === undefined) throw new ArchNoWorkspaceError()
    return workspaceRoot
  }

  private async buildFormalDiagram(
    archRoot: string,
    cleanPath: string,
    mermaid: string,
  ): Promise<Diagram> {
    const diff = await this.store.diffDiagram(archRoot, cleanPath, mermaid)
    return {
      path: cleanPath,
      kind: inferDiagramKind(cleanPath),
      mermaid,
      annotations: this.readAnnotations(mermaid),
      ...(diff !== undefined ? { diff } : {}),
    }
  }

  /**
   * Execute one annotation writeback.
   *
   * Candidate writeback is strict: invalid or missing candidates fail without
   * falling back to formal. The first changing write creates the candidate
   * overlay file (copy-on-write); formal writeback only overwrites an existing
   * formal file. Unchanged sources are never written.
   */
  async apply(
    target: string | WorkspaceTarget,
    relativePath: string,
    mutation: ReviewMutation,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram> {
    const workspaceRoot = await this.resolveWorkspaceRoot(target, signal)
    const { archRoot, cleanPath } = await this.store.resolveExistingDiagram(workspaceRoot, relativePath)

    if (proposalId !== undefined && proposalId.trim().length > 0) {
      const resolved = await this.overlay.readCandidateDiagram(archRoot, proposalId, cleanPath)
      const { mermaid, changed } = applyReviewMutation(resolved.mermaid, mutation)
      if (changed) {
        await this.overlay.writeDiagram(archRoot, proposalId, cleanPath, mermaid)
      }
      const refreshed = changed
        ? await this.overlay.readCandidateDiagram(archRoot, proposalId, cleanPath)
        : resolved
      return {
        path: cleanPath,
        kind: inferDiagramKind(cleanPath),
        mermaid: refreshed.mermaid,
        annotations: this.readAnnotations(refreshed.mermaid),
        proposalId: proposalId.trim(),
        proposalStatus: refreshed.proposalStatus,
        ...(refreshed.diff !== undefined ? { diff: refreshed.diff } : {}),
      }
    }

    const current = await this.store.read(archRoot, cleanPath)
    const { mermaid, changed } = applyReviewMutation(current, mutation)
    if (changed) {
      await this.store.writeExisting(archRoot, cleanPath, mermaid)
    }
    return await this.buildFormalDiagram(archRoot, cleanPath, mermaid)
  }

  async addAnnotation(
    target: string | WorkspaceTarget,
    relativePath: string,
    input: AddAnnotationInput,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram> {
    return await this.apply(target, relativePath, { operation: 'add', input }, proposalId, signal)
  }

  async replyAnnotation(
    target: string | WorkspaceTarget,
    relativePath: string,
    annotationId: string,
    input: ReplyAnnotationInput,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram> {
    return await this.apply(
      target,
      relativePath,
      { operation: 'reply', annotationId, input },
      proposalId,
      signal,
    )
  }

  async setAnnotationStatus(
    target: string | WorkspaceTarget,
    relativePath: string,
    annotationId: string,
    status: ArchAnnotationStatus,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram> {
    return await this.apply(
      target,
      relativePath,
      { operation: 'set-status', annotationId, status },
      proposalId,
      signal,
    )
  }

  async deleteAnnotation(
    target: string | WorkspaceTarget,
    relativePath: string,
    annotationId: string,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram> {
    return await this.apply(target, relativePath, { operation: 'delete', annotationId }, proposalId, signal)
  }

  async clearResolvedAnnotations(
    target: string | WorkspaceTarget,
    relativePath: string,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram> {
    return await this.apply(target, relativePath, { operation: 'clear-resolved' }, proposalId, signal)
  }
}

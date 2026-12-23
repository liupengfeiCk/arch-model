/**
 * Core application service for project architecture modeling (`.arch/`).
 * Mirrors `ArchModelService` and `ArchLocator` in `.arch/arch-model/class.mmd` & `.arch/arch-model/domain.mmd`.
 * @module dsh-harness-arch-model-bundle/service
 */

import { Service, type Context } from '@deepseek-ai/cordis'
import {
  ProposalOverlay,
} from './proposal-overlay.ts'
import { ProposalLifecycle } from './proposal-lifecycle.ts'
import {
  ReviewLedger,
  type AddAnnotationInput,
  type ArchAnnotationStatus,
  type ReplyAnnotationInput,
} from './review-ledger.ts'
import { ViewQuery } from './view-query.ts'
import { ViewStream } from './view-stream.ts'
import {
  WorkspaceStore,
  type ArchLocatorFactory,
  type ArchStoreFactory,
  type WorkspaceTarget,
} from './workspace-store.ts'
import {
  type ArchEdgeVerdict,
  type ArchProposalApproveResult,
  type ArchProposalSummary,
  type ArchTree,
  type Diagram,
} from './types.ts'

export type {
  ArchLocatorFactory,
  ArchModelListener,
  ArchStoreFactory,
  ResolvedDiagramRoot,
  WorkspaceTarget,
} from './workspace-store.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    archModel: ArchModelService
  }
}

export class ArchModelService extends Service {
  private readonly workspaceStore: WorkspaceStore
  private readonly proposalOverlay: ProposalOverlay
  readonly proposalLifecycle: ProposalLifecycle
  /** Read-only query/projection boundary shared with the wire adapter. */
  readonly viewQuery: ViewQuery
  /** Review annotation ledger shared with the query and wire adapters. */
  readonly reviewLedger: ReviewLedger
  /** Live selection stream over the shared workspace watcher. */
  readonly viewStream: ViewStream

  constructor(ctx: Context, options?: { storeFactory?: ArchStoreFactory; locatorFactory?: ArchLocatorFactory }) {
    super(ctx, 'archModel')
    this.workspaceStore = new WorkspaceStore(ctx, options)
    const reviewRef: { ledger?: ReviewLedger } = {}
    this.proposalOverlay = new ProposalOverlay(this.workspaceStore, {
      countOpen: (mermaid) => {
        if (reviewRef.ledger === undefined) {
          throw new Error('ReviewLedger is not initialized for proposal summaries.')
        }
        return reviewRef.ledger.countOpen(mermaid)
      },
    })
    this.reviewLedger = new ReviewLedger(this.workspaceStore, this.proposalOverlay)
    reviewRef.ledger = this.reviewLedger
    this.proposalLifecycle = new ProposalLifecycle(this.proposalOverlay)
    this.viewQuery = new ViewQuery(this.workspaceStore, this.proposalOverlay, this.reviewLedger)
    this.viewStream = new ViewStream(this.workspaceStore, this.viewQuery)
  }

  protected [Service.init](): void {
    this.ctx.effect(() => () => {
      this.workspaceStore.dispose()
    })
  }

  /**
   * Read the full `.arch/` directory tree for a workspace, using its auto-discovered target root.
   * When `proposalId` is provided, overlays the sparse `.arch/.evolve/<proposalId>/` sandbox
   * onto current `.arch/` so the board can switch domains live between `现状 M` and `M*`.
   */
  async getTree(
    target: string | WorkspaceTarget,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<ArchTree> {
    return await this.viewQuery.getTree(target, proposalId, signal)
  }

  /**
   * Read one `.mmd` diagram under the auto-discovered `.arch/` (or overlaid from an evolution proposal).
   */
  async readDiagram(
    target: string | WorkspaceTarget,
    relativePath: string,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram> {
    return await this.viewQuery.readDiagram(target, relativePath, proposalId, signal)
  }

  /** Append one `%% @review` annotation line to an existing `.mmd` diagram without altering diagram body. */
  async addAnnotation(
    target: string | WorkspaceTarget,
    relativePath: string,
    input: AddAnnotationInput,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram> {
    return await this.reviewLedger.addAnnotation(target, relativePath, input, proposalId, signal)
  }

  /** Append a threaded `%% @reply` line under an existing `%% @review` annotation. */
  async replyAnnotation(
    target: string | WorkspaceTarget,
    relativePath: string,
    annotationId: string,
    input: ReplyAnnotationInput,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram> {
    return await this.reviewLedger.replyAnnotation(
      target,
      relativePath,
      annotationId,
      input,
      proposalId,
      signal,
    )
  }

  /** Update `status` (`open` | `resolved`) on a single `%% @review` line in-place. */
  async setAnnotationStatus(
    target: string | WorkspaceTarget,
    relativePath: string,
    annotationId: string,
    status: ArchAnnotationStatus,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram> {
    return await this.reviewLedger.setAnnotationStatus(
      target,
      relativePath,
      annotationId,
      status,
      proposalId,
      signal,
    )
  }

  /** Delete one `%% @review` annotation line (and all its replies) from an existing `.mmd` diagram. */
  async deleteAnnotation(
    target: string | WorkspaceTarget,
    relativePath: string,
    annotationId: string,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram> {
    return await this.reviewLedger.deleteAnnotation(
      target,
      relativePath,
      annotationId,
      proposalId,
      signal,
    )
  }

  /** Remove all `status=resolved` `%% @review` lines (and their replies) from an existing `.mmd` diagram. */
  async clearResolvedAnnotations(
    target: string | WorkspaceTarget,
    relativePath: string,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram> {
    return await this.reviewLedger.clearResolvedAnnotations(
      target,
      relativePath,
      proposalId,
      signal,
    )
  }

  /** Update a human `E_edge` adjudication verdict (`keep` | `cut` | `discuss` | `pending`) in `proposal.yml`. */
  async setEdgeVerdict(
    target: string | WorkspaceTarget,
    proposalId: string,
    edgeId: string,
    verdict: ArchEdgeVerdict,
    signal?: AbortSignal,
  ): Promise<ArchProposalSummary> {
    const normalizedTarget: WorkspaceTarget = typeof target === 'string' ? { workspaceRoot: target } : target
    return await this.proposalLifecycle.setEdgeVerdict(normalizedTarget, proposalId, edgeId, verdict, signal)
  }

  /**
   * Lock a candidate evolution proposal as the approved target (`status: 'approved'`)
   * without overwriting formal `.arch/` or deleting existing `%% @review` annotations.
   */
  async approveProposal(
    target: string | WorkspaceTarget,
    proposalId: string,
    signal?: AbortSignal,
  ): Promise<ArchProposalApproveResult> {
    const normalizedTarget: WorkspaceTarget = typeof target === 'string' ? { workspaceRoot: target } : target
    return await this.proposalLifecycle.approveProposal(normalizedTarget, proposalId, signal)
  }

  /** Discard one candidate proposal, or clear the entire `.arch/.evolve/` sandbox when `proposalId` is omitted. */
  async discardProposal(
    target: string | WorkspaceTarget,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const normalizedTarget: WorkspaceTarget = typeof target === 'string' ? { workspaceRoot: target } : target
    await this.proposalLifecycle.discardProposal(normalizedTarget, proposalId, signal)
  }

  /** Resolve a target workspace or session to its unique workspace root. */
  async resolveWorkspaceRoot(target: WorkspaceTarget, signal?: AbortSignal): Promise<string | undefined> {
    return await this.workspaceStore.resolveWorkspaceRoot(target, signal)
  }

}

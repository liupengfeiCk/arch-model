/**
 * Core application service for project architecture modeling (`.arch/`).
 * Mirrors `ArchModelService` and `ArchLocator` in `.arch/arch-model/class.mmd` & `.arch/arch-model/domain.mmd`.
 * @module dsh-harness-arch-model-bundle/service
 */
import { Service, type Context } from '@deepseek-ai/cordis';
import { ProposalLifecycle } from './proposal-lifecycle.ts';
import { ReviewLedger, type AddAnnotationInput, type ArchAnnotationStatus, type ReplyAnnotationInput } from './review-ledger.ts';
import { ViewQuery } from './view-query.ts';
import { ViewStream } from './view-stream.ts';
import { DiagramValidation, type DiagramCheckReport } from './diagram-validation.ts';
import { type ArchLocatorFactory, type ArchStoreFactory, type WorkspaceTarget } from './workspace-store.ts';
import { type ArchEdgeVerdict, type ArchProposalApproveResult, type ArchProposalSummary, type ArchTree, type Diagram } from './types.ts';
export type { ArchLocatorFactory, ArchModelListener, ArchStoreFactory, ResolvedDiagramRoot, WorkspaceTarget, } from './workspace-store.ts';
declare module '@deepseek-ai/cordis' {
    interface Context {
        archModel: ArchModelService;
    }
}
export declare class ArchModelService extends Service {
    private readonly workspaceStore;
    private readonly proposalOverlay;
    readonly proposalLifecycle: ProposalLifecycle;
    /** Read-only query/projection boundary shared with the wire adapter. */
    readonly viewQuery: ViewQuery;
    /** Review annotation ledger shared with the query and wire adapters. */
    readonly reviewLedger: ReviewLedger;
    /** Live selection stream over the shared workspace watcher. */
    readonly viewStream: ViewStream;
    /** Read-only validation of `.arch/**\/*.mmd` diagrams (parse then render). */
    readonly diagramValidation: DiagramValidation;
    constructor(ctx: Context, options?: {
        storeFactory?: ArchStoreFactory;
        locatorFactory?: ArchLocatorFactory;
    });
    protected [Service.init](): void;
    /**
     * Read the full `.arch/` directory tree for a workspace, using its auto-discovered target root.
     * When `proposalId` is provided, overlays the sparse `.arch/.evolve/<proposalId>/` sandbox
     * onto current `.arch/` so the board can switch domains live between `现状 M` and `M*`.
     */
    getTree(target: string | WorkspaceTarget, proposalId?: string, signal?: AbortSignal): Promise<ArchTree>;
    /**
     * Read one `.mmd` diagram under the auto-discovered `.arch/` (or overlaid from an evolution proposal).
     */
    readDiagram(target: string | WorkspaceTarget, relativePath: string, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
    /** Append one `%% @review` annotation line to an existing `.mmd` diagram without altering diagram body. */
    addAnnotation(target: string | WorkspaceTarget, relativePath: string, input: AddAnnotationInput, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
    /** Append a threaded `%% @reply` line under an existing `%% @review` annotation. */
    replyAnnotation(target: string | WorkspaceTarget, relativePath: string, annotationId: string, input: ReplyAnnotationInput, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
    /** Update `status` (`open` | `resolved`) on a single `%% @review` line in-place. */
    setAnnotationStatus(target: string | WorkspaceTarget, relativePath: string, annotationId: string, status: ArchAnnotationStatus, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
    /** Delete one `%% @review` annotation line (and all its replies) from an existing `.mmd` diagram. */
    deleteAnnotation(target: string | WorkspaceTarget, relativePath: string, annotationId: string, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
    /** Remove all `status=resolved` `%% @review` lines (and their replies) from an existing `.mmd` diagram. */
    clearResolvedAnnotations(target: string | WorkspaceTarget, relativePath: string, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
    /** Update a human `E_edge` adjudication verdict (`keep` | `cut` | `discuss` | `pending`) in `proposal.yml`. */
    setEdgeVerdict(target: string | WorkspaceTarget, proposalId: string, edgeId: string, verdict: ArchEdgeVerdict, signal?: AbortSignal): Promise<ArchProposalSummary>;
    /**
     * Lock a candidate evolution proposal as the approved target (`status: 'approved'`)
     * without overwriting formal `.arch/` or deleting existing `%% @review` annotations.
     */
    approveProposal(target: string | WorkspaceTarget, proposalId: string, signal?: AbortSignal): Promise<ArchProposalApproveResult>;
    /** Discard one candidate proposal, or clear the entire `.arch/.evolve/` sandbox when `proposalId` is omitted. */
    discardProposal(target: string | WorkspaceTarget, proposalId?: string, signal?: AbortSignal): Promise<void>;
    /** Resolve a target workspace or session to its unique workspace root. */
    resolveWorkspaceRoot(target: WorkspaceTarget, signal?: AbortSignal): Promise<string | undefined>;
    /**
     * Validate `.arch/**\/*.mmd` diagrams without modifying them. Runs parse
     * then render for every selected diagram and returns every failure at once.
     */
    checkDiagrams(target: string | WorkspaceTarget, scope?: string | readonly string[], signal?: AbortSignal): Promise<DiagramCheckReport>;
}

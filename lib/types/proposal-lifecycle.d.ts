/**
 * Proposal lifecycle deep module.
 *
 * Owns draft / approved / converging / archived / discarded state transitions
 * and orchestrates adjudication, approval, archive and discard across the
 * ProposalOverlay boundary. It never reads or writes formal diagrams directly.
 *
 * @module dsh-harness-arch-model-bundle/proposal-lifecycle
 */
import { type ProposalConvergenceSnapshot, type ProposalLifecycleRecord, type ProposalMetadata } from './proposal-overlay.ts';
import type { ArchEdgeVerdict, ArchProposalApproveResult, ArchProposalStatus, ArchProposalSummary } from './types.ts';
import type { ResolvedTreeRoot, WorkspaceTarget } from './workspace-store.ts';
export type ProposalLifecycleState = 'draft' | 'approved' | 'converging' | 'archived' | 'discarded';
export declare class ProposalLifecycleError extends Error {
    readonly code: "ARCH_PROPOSAL_LIFECYCLE_INVALID";
    constructor(message: string);
}
/** Narrow overlay face consumed by the lifecycle; no sandbox details leak in. */
export interface ProposalLifecycleOverlay {
    readMetadata(archRoot: string, proposalId: string): Promise<ProposalMetadata>;
    updateStatus(archRoot: string, proposalId: string, status: ArchProposalStatus): Promise<void>;
    cleanupSiblings(archRoot: string, keepProposalId: string): Promise<readonly string[]>;
    inspectSummary(archRoot: string, proposalId: string, baseFiles?: readonly string[]): Promise<ArchProposalSummary>;
    inspectConvergence?(archRoot: string, proposalId: string, baseFiles?: readonly string[]): Promise<ProposalConvergenceSnapshot>;
    readLifecycleRecord?(archRoot: string, proposalId: string): Promise<ProposalLifecycleRecord | undefined>;
    writeLifecycleRecord?(archRoot: string, proposalId: string, record: ProposalLifecycleRecord): Promise<void>;
    setEdgeVerdict(archRoot: string, proposalId: string, edgeId: string, verdict: ArchEdgeVerdict, baseFiles: readonly string[]): Promise<ArchProposalSummary>;
    cleanupProposal(archRoot: string, proposalId?: string): Promise<void>;
}
/** Workspace/overlay face used by lifecycle actions that accept a request target. */
export interface ProposalWorkspacePort {
    resolveWorkspaceRoot(target: WorkspaceTarget, signal?: AbortSignal): Promise<string | undefined>;
    resolveTreeRoot(workspaceRoot: string): Promise<ResolvedTreeRoot>;
    listFiles(rootDir: string): Promise<readonly string[]>;
}
/**
 * Lifecycle state machine and action orchestrator.
 */
export declare class ProposalLifecycle {
    private readonly overlay;
    private readonly workspace?;
    private readonly states;
    private readonly approvedFingerprints;
    constructor(overlay: ProposalLifecycleOverlay, workspace?: ProposalWorkspacePort | undefined);
    private key;
    private workspacePort;
    private resolveRequiredRoot;
    private resolveOptionalRoot;
    private resolveRequiredContext;
    /** Update one E_edge verdict for a request target, resolving its modeling root. */
    setEdgeVerdict(archRoot: string, proposalId: string, edgeId: string, verdict: ArchEdgeVerdict, baseFiles?: readonly string[]): Promise<ArchProposalSummary>;
    setEdgeVerdict(target: WorkspaceTarget, proposalId: string, edgeId: string, verdict: ArchEdgeVerdict, signal?: AbortSignal): Promise<ArchProposalSummary>;
    private setEdgeVerdictAtRoot;
    private snapshotConvergence;
    private readPersistedRecord;
    private persistRecord;
    /**
     * Inspect the lifecycle state without mutating the proposal. An approved
     * proposal becomes converging once formal target state changes from its
     * approved convergence baseline; that phase is persisted through the overlay.
     */
    stateOf(archRoot: string, proposalId: string, baseFiles?: readonly string[]): Promise<ProposalLifecycleState>;
    /** Approve a request target's proposal after resolving its modeling root and formal baseline. */
    approveProposal(target: WorkspaceTarget, proposalId: string, signal?: AbortSignal): Promise<ArchProposalApproveResult>;
    /**
     * Discard a proposal through a request target. When no modeling root exists
     * this is a successful no-op; an approved proposal with zero convergence
     * diff takes the archive cleanup path, while unreadable metadata remains
     * explicitly cleanable through discard.
     */
    discardProposal(target: WorkspaceTarget, proposalId?: string, signal?: AbortSignal): Promise<void>;
    /**
     * Draft → Approved. The approved status is written first; sibling cleanup
     * and remaining-diff recalculation are intentionally non-rollback steps.
     */
    approve(archRoot: string, proposalId: string, baseFiles: readonly string[]): Promise<ArchProposalApproveResult>;
    /**
     * Approved/Converging → Converging → Archived. Remaining convergence diff
     * must be zero; a change from the approved formal baseline moves an approved
     * proposal into converging, and cleanup failure leaves it in converging and
     * preserves the candidate sandbox.
     */
    archive(archRoot: string, proposalId: string, baseFiles: readonly string[]): Promise<void>;
    /**
     * Draft/Approved → Discarded. Cleanup failure preserves the candidate
     * sandbox and leaves the prior state untouched; terminal states reject.
     */
    discard(archRoot: string, rawProposalId?: string): Promise<void>;
}
//# sourceMappingURL=proposal-lifecycle.d.ts.map
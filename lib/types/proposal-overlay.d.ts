/**
 * Proposal sandbox and sparse overlay deep module.
 *
 * Owns candidate lookup/validation, sparse overlay reads, copy-on-write
 * writes, deleted-diagram bookkeeping, single-contract proposal metadata and
 * sandbox cleanup. Callers see effective diagrams/tree state and summaries;
 * sandbox paths and sparse bookkeeping stay private.
 *
 * @module dsh-harness-arch-model-bundle/proposal-overlay
 */
import { type DiagramDiff } from './git-diff.ts';
import { type ArchComplexityLedger, type ArchEdgeDecision, type ArchEdgeVerdict, type ArchEvolveStrategy, type ArchProposalFileStatus, type ArchProposalStatus, type ArchProposalSummary } from './types.ts';
import type { ResolvedTreeRoot, WorkspaceStore, WorkspaceTarget } from './workspace-store.ts';
export declare const PROPOSAL_META_FILE = "proposal.yml";
export declare class ProposalMetadataError extends Error {
    readonly code: "ARCH_PROPOSAL_METADATA_INVALID";
    constructor(message: string);
}
export interface ProposalMetadata {
    readonly title: string;
    readonly status: ArchProposalStatus;
    readonly strategy: ArchEvolveStrategy;
    readonly scope: readonly string[];
    readonly summary: string;
    readonly complexity: ArchComplexityLedger;
    readonly edgeDecisions: readonly ArchEdgeDecision[];
    readonly deletedDiagrams: readonly string[];
}
export interface ResolvedCandidateDiagram {
    readonly mermaid: string;
    readonly proposalStatus: ArchProposalFileStatus | 'unchanged';
    readonly diff?: DiagramDiff | undefined;
}
export type ResolvedProposalDiagram = ResolvedCandidateDiagram;
export interface ProposalConvergenceSnapshot {
    readonly summary: ArchProposalSummary;
    /** Opaque fingerprint of formal target state; changes when convergence touches a proposal target. */
    readonly fingerprint: string;
}
export interface ProposalLifecycleRecord {
    readonly phase: 'approved' | 'converging';
    readonly approvedFingerprint?: string | undefined;
}
export interface ProposalTreeState {
    readonly selected: 'candidate' | 'formal';
    readonly proposalId?: string;
    readonly summary?: ArchProposalSummary;
    readonly files?: readonly string[];
    readonly contents?: ReadonlyMap<string, string>;
    readonly statuses?: ReadonlyMap<string, ArchProposalFileStatus>;
    readonly candidateInvalid?: boolean;
    readonly candidateCleared?: boolean;
}
export interface ProposalDiagramSelection {
    readonly selected: 'candidate' | 'formal';
    readonly proposalId?: string;
    readonly mermaid: string;
    readonly proposalStatus?: ArchProposalFileStatus | 'unchanged';
    readonly diff?: DiagramDiff | undefined;
    readonly candidateInvalid?: boolean;
    readonly candidateCleared?: boolean;
}
/** Validate and normalize a proposal directory identifier under `.arch/.evolve/`. */
export declare function normalizeProposalId(raw: string): string;
/**
 * Candidate sandbox & sparse overlay deep module.
 */
export declare class ProposalOverlay {
    private readonly store;
    private readonly reviewCount?;
    constructor(store: WorkspaceStore, reviewCount?: {
        countOpen(mermaid: string): number;
    } | undefined);
    /** Resolve the workspace root for a candidate lifecycle target. */
    resolveWorkspaceRoot(target: WorkspaceTarget, signal?: AbortSignal): Promise<string | undefined>;
    /** Resolve the modeling root for a candidate lifecycle target. */
    resolveTreeRoot(workspaceRoot: string): Promise<ResolvedTreeRoot>;
    /** Enumerate formal diagram files for candidate convergence checks. */
    listFiles(rootDir: string): Promise<readonly string[]>;
    readMetadata(archRoot: string, rawProposalId: string): Promise<ProposalMetadata>;
    readLifecycleRecord(archRoot: string, rawProposalId: string): Promise<ProposalLifecycleRecord | undefined>;
    writeLifecycleRecord(archRoot: string, rawProposalId: string, record: ProposalLifecycleRecord): Promise<void>;
    listProposals(archRoot: string, baseFiles: readonly string[]): Promise<readonly ArchProposalSummary[]>;
    inspectSummary(archRoot: string, rawProposalId: string, baseFiles?: readonly string[]): Promise<ArchProposalSummary>;
    inspectConvergence(archRoot: string, rawProposalId: string, baseFiles?: readonly string[]): Promise<ProposalConvergenceSnapshot>;
    readTreeState(archRoot: string, rawProposalId: string, baseFiles: readonly string[]): Promise<ProposalTreeState>;
    readDiagram(archRoot: string, rawProposalId: string, relativePath: string): Promise<ProposalDiagramSelection>;
    /**
     * Strict candidate read used by write paths: an invalid/missing candidate
     * fails instead of falling back to formal.
     */
    readCandidateDiagram(archRoot: string, rawProposalId: string, relativePath: string): Promise<ResolvedCandidateDiagram>;
    writeDiagram(archRoot: string, rawProposalId: string, relativePath: string, mermaid: string): Promise<void>;
    setEdgeVerdict(archRoot: string, rawProposalId: string, edgeId: string, verdict: ArchEdgeVerdict, baseFiles: readonly string[]): Promise<ArchProposalSummary>;
    updateStatus(archRoot: string, rawProposalId: string, status: ArchProposalStatus): Promise<void>;
    cleanupSiblings(archRoot: string, keepProposalId: string): Promise<readonly string[]>;
    cleanupProposal(archRoot: string, rawProposalId?: string): Promise<void>;
    private fallbackFormalDiagram;
    private resolveCandidateDiagram;
    private computeSnapshot;
    private buildSnapshot;
}
//# sourceMappingURL=proposal-overlay.d.ts.map
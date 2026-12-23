/**
 * Shared proposal DTO contract (`impl/proposal/dto-proposal.mmd`).
 * Pure types shared by host and browser clients.
 * @module dsh-harness-arch-model-bundle/dto/proposal
 */
export type ArchEvolveStrategy = 'localize' | 'model-shift' | 'refine-and-shift';
export type ArchEdgeVerdict = 'pending' | 'keep' | 'cut' | 'discuss';
export type ArchProposalStatus = 'draft' | 'approved';
export type ArchProposalFileStatus = 'added' | 'modified' | 'deleted';
export interface ArchComplexityLedger {
    readonly eliminatedAccidental: readonly string[];
    readonly localizedEssential: readonly string[];
    readonly newAbstractions: readonly string[];
}
export interface ArchEdgeDecision {
    readonly id: string;
    readonly diagram: string;
    readonly targets: readonly string[];
    readonly rule: string;
    readonly cost: string;
    readonly verdict: ArchEdgeVerdict;
}
export interface ArchProposalSummary {
    readonly id: string;
    readonly title: string;
    readonly status: ArchProposalStatus;
    readonly strategy: ArchEvolveStrategy;
    readonly scope: readonly string[];
    readonly summary: string;
    readonly complexity: ArchComplexityLedger;
    readonly edgeDecisions: readonly ArchEdgeDecision[];
    readonly deletedDiagrams: readonly string[];
    readonly modifiedDiagrams: readonly string[];
    readonly addedDiagrams: readonly string[];
    readonly openAnnotations: number;
    readonly addedNodes: number;
    readonly removedNodes: number;
}
export interface ArchProposalApproveResult {
    readonly proposalId: string;
    readonly title: string;
    readonly status: 'approved';
    readonly modifiedDiagrams: readonly string[];
    readonly addedDiagrams: readonly string[];
    readonly deletedDiagrams: readonly string[];
    readonly discardedSiblings: readonly string[];
    readonly edgeDecisions: readonly ArchEdgeDecision[];
}
//# sourceMappingURL=proposal.d.ts.map
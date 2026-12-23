/**
 * Pure prompt builders for steering the active chat session from the
 * Interactive Architecture Evolution Board (`ArchWebView`).
 * @module dsh-harness-arch-model-bundle/ui/evolve-prompts
 */
import type { ArchAnnotation, ArchProposalApproveResult, ArchProposalSummary } from './types.ts';
export type EvolveLever = 'localize' | 'question-edge' | 'paradigm';
export declare function collectHumanAnnotations(annotations: readonly ArchAnnotation[]): readonly ArchAnnotation[];
export declare function buildEvolveLaunchPrompt(options: {
    readonly scopes: readonly string[];
    readonly lever: EvolveLever;
    readonly intuition: string;
    readonly currentDiagramPath: string | null;
    readonly currentHumanAnnotations: readonly ArchAnnotation[];
}): string;
export declare function buildProposalFeedbackPrompt(options: {
    readonly proposal: ArchProposalSummary;
    readonly currentDiagramPath: string | null;
    readonly humanAnnotations: readonly ArchAnnotation[];
}): string;
export declare function buildDiagramNotesFeedbackPrompt(options: {
    readonly diagramPath: string;
    readonly proposalId: string | null;
    readonly humanAnnotations: readonly ArchAnnotation[];
}): string;
export declare function buildApproveHandoffPrompt(result: ArchProposalApproveResult): string;
//# sourceMappingURL=evolve-prompts.d.ts.map
/**
 * EvolutionLens: candidate graph/coverage/complexity ledger, edge verdicts,
 * diff/approval/archive controls and the evolution launch drawer. Actions are
 * submitted through BoardClient; evolution/feedback/handoff prompts are sent
 * through SessionBridge.
 * @module dsh-harness-arch-model-bundle/ui/EvolutionLens
 */
import { type ReactNode } from 'react';
import type { EvolveLever } from './evolve-prompts.ts';
import type { ArchAnnotation, ArchProposalSummary } from './types.ts';
import type { ArchModelLocaleKey } from './locales.ts';
type ArchTranslate = (key: ArchModelLocaleKey) => string;
export interface EvolutionLensState {
    readonly decisionExpanded: boolean;
    readonly setDecisionExpanded: (updater: boolean | ((prev: boolean) => boolean)) => void;
    readonly evolveDrawerOpen: boolean;
    readonly setEvolveDrawerOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
    readonly evolveScopes: readonly string[];
    readonly setEvolveScopes: (scopes: readonly string[] | ((prev: readonly string[]) => readonly string[])) => void;
    readonly evolveLever: EvolveLever;
    readonly setEvolveLever: (lever: EvolveLever) => void;
    readonly evolveIntuition: string;
    readonly setEvolveIntuition: (value: string) => void;
    readonly adoptConfirming: boolean;
    readonly setAdoptConfirming: (value: boolean) => void;
    readonly discardConfirming: boolean;
    readonly setDiscardConfirming: (value: boolean) => void;
    readonly busyProposalAction: boolean;
    readonly setBusyProposalAction: (value: boolean) => void;
    readonly updatingEdgeId: string | null;
    readonly setUpdatingEdgeId: (id: string | null) => void;
}
export declare function useEvolutionLensState(): EvolutionLensState;
export interface EvolutionLensProps {
    readonly t: ArchTranslate;
    readonly lens: EvolutionLensState;
    readonly activeProposalId: string | null;
    readonly activeProposal: ArchProposalSummary | null;
    readonly proposals: readonly ArchProposalSummary[];
    readonly scopeChoices: readonly string[];
    readonly humanAnnotations: readonly ArchAnnotation[];
    readonly onToggleEvolveScope: (scope: string) => void;
    readonly onLaunchEvolution: () => void;
    readonly onSelectLens: (proposalId: string | null) => void;
    readonly onConfirmApproveProposal: () => void;
    readonly onDiscardProposal: (proposalId: string | undefined, archive: boolean) => void;
    readonly onLocateEdgeDecision: (edge: ArchProposalSummary['edgeDecisions'][number]) => void;
    readonly onSetEdgeVerdict: (edgeId: string, verdict: 'keep' | 'cut' | 'discuss') => void;
    readonly onSendProposalFeedback: () => void;
}
export declare function EvolutionLens(props: EvolutionLensProps): ReactNode;
export {};
//# sourceMappingURL=EvolutionLens.d.ts.map
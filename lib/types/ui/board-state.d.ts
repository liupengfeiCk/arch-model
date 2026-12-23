/**
 * Pure TreeNavigator / board state machine.
 *
 * Mirrors `.arch/arch-model/impl/view/flow-board-state.mmd` and the
 * `TreeNavigator` contract in `class-surface.mmd`: candidate-lens stage,
 * native-click navigation/history, workspace reset, first-seen `impl/`
 * collapse, changed-only filter and default selection fallback. It has no
 * query, writeback or rendering side effects.
 *
 * @module dsh-harness-arch-model-bundle/ui/board-state
 */
import type { ArchProposalSummary, ArchTree, TreeNode } from './types.ts';
export interface BoardHistory {
    readonly entries: readonly string[];
    readonly index: number;
}
export interface BoardState {
    readonly selectedPath: string | null;
    readonly collapsedDirs: ReadonlySet<string>;
    readonly seenImplDirs: ReadonlySet<string>;
    readonly onlyChanged: boolean;
    readonly history: BoardHistory;
}
export type BoardEvent = {
    readonly type: 'workspace-switch';
} | {
    readonly type: 'tree-arrived';
    readonly tree: ArchTree;
} | {
    readonly type: 'navigate';
    readonly path: string;
    readonly pushHistory?: boolean;
    readonly expandAncestors?: boolean;
} | {
    readonly type: 'back';
} | {
    readonly type: 'forward';
} | {
    readonly type: 'toggle-dir';
    readonly path: string;
} | {
    readonly type: 'set-only-changed';
    readonly value: boolean;
} | {
    readonly type: 'candidate-lens';
    readonly proposal: ArchProposalSummary | null;
};
export interface CandidateLensPlan {
    readonly onlyChanged: boolean;
    readonly targetPath: string | null;
    readonly notice: 'jumped' | 'no-changes' | null;
}
export declare function createBoardState(): BoardState;
/** Reset stage: workspace/session switch clears seen impl dirs, collapse, history, filter and selection. */
export declare function resetBoardState(): BoardState;
export declare function isImplDir(node: TreeNode): boolean;
export declare function collectDiagramPaths(nodes: readonly TreeNode[]): string[];
export declare function collectImplDirPaths(nodes: readonly TreeNode[]): string[];
/**
 * Keep diagrams with repository changes or candidate status (including
 * candidate-evicted `deleted` entries) and the ancestor directories needed
 * to render them.
 */
export declare function filterChangedTreeNodes(nodes: readonly TreeNode[]): readonly TreeNode[];
/** Select stage fallback: root context/overview only, then first architecture-layer graph, then first graph. */
export declare function pickInitialDiagram(nodes: readonly TreeNode[]): string | null;
export declare function ancestorDirs(diagramPath: string): string[];
/** Candidate-lens entry stage: enable changed-only only for a valid proposal with changes. */
export declare function candidateLensPlan(proposal: ArchProposalSummary | null, selectedPath: string | null): CandidateLensPlan;
export declare function proposalChangedDiagrams(proposal: ArchProposalSummary): readonly string[];
export declare function displayedTreeNodes(state: BoardState, tree: ArchTree | null): readonly TreeNode[];
export declare function reduceBoardState(state: BoardState, event: BoardEvent): BoardState;
//# sourceMappingURL=board-state.d.ts.map
/**
 * TreeNavigator: owns directory-tree filter/collapse/selection/history state
 * through the pure `flow-board-state` reducer and renders the tree pane.
 * Native clicks and returned navigation requests are dispatched through this
 * boundary; it never queries the workspace or writes diagrams.
 * @module dsh-harness-arch-model-bundle/ui/TreeNavigator
 */
import { type ReactNode } from 'react';
import { type BoardState } from './board-state.ts';
import type { ArchTree } from './types.ts';
import type { ArchModelLocaleKey } from './locales.ts';
type ArchTranslate = (key: ArchModelLocaleKey) => string;
export interface NavigateOptions {
    readonly pushHistory?: boolean;
    readonly expandAncestors?: boolean;
}
export interface TreeNavigatorController {
    readonly board: BoardState;
    readonly selectedPath: string | null;
    readonly collapsedDirs: ReadonlySet<string>;
    readonly onlyChanged: boolean;
    readonly treeOpen: boolean;
    readonly canGoBack: boolean;
    readonly canGoForward: boolean;
    readonly setTreeOpen: (updater: boolean | ((open: boolean) => boolean)) => void;
    readonly toggleTreeOpen: () => void;
    readonly navigate: (path: string, options?: NavigateOptions) => void;
    readonly back: () => void;
    readonly forward: () => void;
    readonly toggleDir: (path: string) => void;
    readonly setOnlyChanged: (value: boolean) => void;
    readonly reset: () => void;
    readonly treeArrived: (tree: ArchTree) => void;
}
/** State/controller half of TreeNavigator (consumed by the board orchestrator). */
export declare function useTreeNavigator(): TreeNavigatorController;
export interface TreeNavigatorProps {
    readonly tree: ArchTree | null;
    readonly isEmpty: boolean;
    readonly treeOpen: boolean;
    readonly activeProposalId: string | null;
    readonly board: BoardState;
    readonly t: ArchTranslate;
    readonly onToggleDir: (path: string) => void;
    readonly onNavigate: (path: string, options?: NavigateOptions) => void;
    readonly onOnlyChanged: (value: boolean) => void;
}
export declare function TreeNavigator(props: TreeNavigatorProps): ReactNode;
export {};
//# sourceMappingURL=TreeNavigator.d.ts.map
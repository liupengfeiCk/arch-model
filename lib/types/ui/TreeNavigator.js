import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
/**
 * TreeNavigator: owns directory-tree filter/collapse/selection/history state
 * through the pure `flow-board-state` reducer and renders the tree pane.
 * Native clicks and returned navigation requests are dispatched through this
 * boundary; it never queries the workspace or writes diagrams.
 * @module dsh-harness-arch-model-bundle/ui/TreeNavigator
 */
import { useCallback, useReducer, useState } from 'react';
import { createBoardState, displayedTreeNodes, isImplDir, reduceBoardState, } from "./board-state.js";
import { kindMeta } from "./view-helpers.js";
import css from './ArchWebView.module.css';
/** State/controller half of TreeNavigator (consumed by the board orchestrator). */
export function useTreeNavigator() {
    const [board, dispatchBoard] = useReducer(reduceBoardState, undefined, createBoardState);
    const [treeOpen, setTreeOpen] = useState(true);
    const { selectedPath, collapsedDirs, onlyChanged, history } = board;
    const canGoBack = history.index > 0;
    const canGoForward = history.index >= 0 && history.index < history.entries.length - 1;
    const navigate = useCallback((path, options) => {
        dispatchBoard({
            type: 'navigate',
            path,
            ...(options?.pushHistory !== undefined ? { pushHistory: options.pushHistory } : {}),
            ...(options?.expandAncestors !== undefined ? { expandAncestors: options.expandAncestors } : {}),
        });
    }, []);
    const back = useCallback(() => { dispatchBoard({ type: 'back' }); }, []);
    const forward = useCallback(() => { dispatchBoard({ type: 'forward' }); }, []);
    const toggleDir = useCallback((path) => {
        dispatchBoard({ type: 'toggle-dir', path });
    }, []);
    const setOnlyChanged = useCallback((value) => {
        dispatchBoard({ type: 'set-only-changed', value });
    }, []);
    const reset = useCallback(() => { dispatchBoard({ type: 'workspace-switch' }); }, []);
    const treeArrived = useCallback((tree) => {
        dispatchBoard({ type: 'tree-arrived', tree });
    }, []);
    const toggleTreeOpen = useCallback(() => { setTreeOpen(open => !open); }, []);
    return {
        board,
        selectedPath,
        collapsedDirs,
        onlyChanged,
        treeOpen,
        canGoBack,
        canGoForward,
        setTreeOpen,
        toggleTreeOpen,
        navigate,
        back,
        forward,
        toggleDir,
        setOnlyChanged,
        reset,
        treeArrived,
    };
}
export function TreeNavigator(props) {
    const { tree, isEmpty, treeOpen, activeProposalId, board, t, onToggleDir, onNavigate, onOnlyChanged, } = props;
    const { selectedPath, collapsedDirs, onlyChanged } = board;
    const displayedNodes = displayedTreeNodes(board, tree);
    const changedCount = tree?.changedCount ?? 0;
    const renderTreeNodes = (nodes, depth) => {
        return nodes.map((node) => {
            const openCount = node.openAnnotations ?? 0;
            if (node.type === 'DIR') {
                const collapsed = onlyChanged ? false : collapsedDirs.has(node.path);
                const impl = isImplDir(node);
                const dirChanged = node.changedCount ?? 0;
                return (_jsxs("div", { children: [_jsxs("button", { type: "button", className: css.treeRow, style: { paddingLeft: `${8 + depth * 14}px` }, onClick: () => { onToggleDir(node.path); }, title: impl ? t('tree.implTooltip') : node.path, children: [_jsx("span", { className: css.treeChevron, children: collapsed ? '▸' : '▾' }), _jsxs("span", { className: css.treeName, children: [node.name, "/"] }), dirChanged > 0 && (activeProposalId !== null ? (_jsxs("span", { className: css.proposalBadgeDir, title: `${dirChanged} ${t('tree.filterProposalChanged')}`, children: ["\u2726", dirChanged] })) : (_jsxs("span", { className: css.gitBadgeDir, title: `${dirChanged} ${t('tree.filterChanged')}`, children: ["~", dirChanged] }))), openCount > 0 && (_jsx("span", { className: css.reviewBadgeDir, title: `${openCount} ${t('review.openCount')}`, children: openCount })), impl && _jsx("span", { className: css.dirImplTag, children: t('tree.implBadge') })] }), !collapsed && renderTreeNodes(node.children, depth + 1)] }, node.path));
            }
            const selected = selectedPath === node.path;
            const badge = kindMeta(node.kind);
            const isDeletedInProposal = node.proposalStatus === 'deleted';
            return (_jsxs("button", { type: "button", className: `${css.treeRow} ${selected ? css.treeRowSelected : ''} ${isDeletedInProposal ? css.treeRowDeleted : ''}`, style: { paddingLeft: `${8 + depth * 14}px` }, onClick: () => {
                    onNavigate(node.path, { pushHistory: true, expandAncestors: false });
                }, title: node.path, children: [_jsx("span", { className: css.treeChevron, children: "\u2022" }), _jsx("span", { className: css.treeName, children: node.name }), node.proposalStatus === 'added' ? (_jsx("span", { className: css.proposalBadgeAdded, title: t('evolve.badgeAddedTip'), children: t('evolve.badgeAdded') })) : node.gitStatus === 'added' && (_jsx("span", { className: css.gitBadgeAdded, title: t('diff.fileAdded'), children: "A" })), node.proposalStatus === 'modified' ? (_jsx("span", { className: css.proposalBadgeModified, title: t('evolve.badgeModifiedTip'), children: t('evolve.badgeModified') })) : node.gitStatus === 'modified' && (_jsx("span", { className: css.gitBadgeModified, title: t('diff.fileModified'), children: "M" })), isDeletedInProposal && (_jsx("span", { className: css.proposalBadgeDeleted, title: t('evolve.deletedBanner'), children: t('evolve.deletedBadge') })), openCount > 0 && (_jsx("span", { className: css.reviewBadge, title: `${openCount} ${t('review.openCount')}`, children: openCount })), _jsx("span", { className: `${css.kindTag} ${badge.className}`, children: badge.label })] }, node.path));
        });
    };
    if (!treeOpen)
        return null;
    return (_jsxs("aside", { className: css.treePane, "aria-label": t('tree.title'), children: [_jsxs("div", { className: css.treeHeaderRow, children: [_jsx("span", { className: css.treeHeaderTitle, children: t('tree.title') }), changedCount > 0 && (_jsxs("div", { className: css.treeFilterGroup, children: [_jsx("button", { type: "button", className: `${css.treeFilterBtn} ${!onlyChanged ? css.treeFilterBtnActive : ''}`, onClick: () => { onOnlyChanged(false); }, children: t('tree.filterAll') }), _jsxs("button", { type: "button", className: `${css.treeFilterBtn} ${onlyChanged ? css.treeFilterBtnActive : ''}`, onClick: () => { onOnlyChanged(true); }, children: [activeProposalId !== null ? t('tree.filterProposalChanged') : t('tree.filterChanged'), " (", changedCount, ")"] })] }))] }), _jsxs("div", { className: css.treeList, children: [tree !== null && displayedNodes.length > 0 && renderTreeNodes(displayedNodes, 0), tree !== null && onlyChanged && displayedNodes.length === 0 && (_jsx("div", { className: css.emptyState, children: _jsx("p", { className: css.emptyBody, children: t('tree.noChanged') }) })), isEmpty && (_jsx("div", { className: css.emptyState, children: _jsx("p", { className: css.emptyBody, children: t('tree.empty.title') }) }))] })] }));
}
//# sourceMappingURL=TreeNavigator.js.map
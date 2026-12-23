/**
 * TreeNavigator: owns directory-tree filter/collapse/selection/history state
 * through the pure `flow-board-state` reducer and renders the tree pane.
 * Native clicks and returned navigation requests are dispatched through this
 * boundary; it never queries the workspace or writes diagrams.
 * @module dsh-harness-arch-model-bundle/ui/TreeNavigator
 */

import { useCallback, useReducer, useState, type ReactNode } from 'react'
import {
  createBoardState,
  displayedTreeNodes,
  isImplDir,
  reduceBoardState,
  type BoardState,
} from './board-state.ts'
import type { ArchTree, TreeNode } from './types.ts'
import type { ArchModelLocaleKey } from './locales.ts'
import type {} from './locales.ts'
import { kindMeta } from './view-helpers.ts'
import css from './ArchWebView.module.css'

type ArchTranslate = (key: ArchModelLocaleKey) => string

export interface NavigateOptions {
  readonly pushHistory?: boolean
  readonly expandAncestors?: boolean
}

export interface TreeNavigatorController {
  readonly board: BoardState
  readonly selectedPath: string | null
  readonly collapsedDirs: ReadonlySet<string>
  readonly onlyChanged: boolean
  readonly treeOpen: boolean
  readonly canGoBack: boolean
  readonly canGoForward: boolean
  readonly setTreeOpen: (updater: boolean | ((open: boolean) => boolean)) => void
  readonly toggleTreeOpen: () => void
  readonly navigate: (path: string, options?: NavigateOptions) => void
  readonly back: () => void
  readonly forward: () => void
  readonly toggleDir: (path: string) => void
  readonly setOnlyChanged: (value: boolean) => void
  readonly reset: () => void
  readonly treeArrived: (tree: ArchTree) => void
}

/** State/controller half of TreeNavigator (consumed by the board orchestrator). */
export function useTreeNavigator(): TreeNavigatorController {
  const [board, dispatchBoard] = useReducer(reduceBoardState, undefined, createBoardState)
  const [treeOpen, setTreeOpen] = useState(true)
  const { selectedPath, collapsedDirs, onlyChanged, history } = board
  const canGoBack = history.index > 0
  const canGoForward = history.index >= 0 && history.index < history.entries.length - 1

  const navigate = useCallback((path: string, options?: NavigateOptions): void => {
    dispatchBoard({
      type: 'navigate',
      path,
      ...(options?.pushHistory !== undefined ? { pushHistory: options.pushHistory } : {}),
      ...(options?.expandAncestors !== undefined ? { expandAncestors: options.expandAncestors } : {}),
    })
  }, [])
  const back = useCallback((): void => { dispatchBoard({ type: 'back' }) }, [])
  const forward = useCallback((): void => { dispatchBoard({ type: 'forward' }) }, [])
  const toggleDir = useCallback((path: string): void => {
    dispatchBoard({ type: 'toggle-dir', path })
  }, [])
  const setOnlyChanged = useCallback((value: boolean): void => {
    dispatchBoard({ type: 'set-only-changed', value })
  }, [])
  const reset = useCallback((): void => { dispatchBoard({ type: 'workspace-switch' }) }, [])
  const treeArrived = useCallback((tree: ArchTree): void => {
    dispatchBoard({ type: 'tree-arrived', tree })
  }, [])
  const toggleTreeOpen = useCallback((): void => { setTreeOpen(open => !open) }, [])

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
  }
}

export interface TreeNavigatorProps {
  readonly tree: ArchTree | null
  readonly isEmpty: boolean
  readonly treeOpen: boolean
  readonly activeProposalId: string | null
  readonly board: BoardState
  readonly t: ArchTranslate
  readonly onToggleDir: (path: string) => void
  readonly onNavigate: (path: string, options?: NavigateOptions) => void
  readonly onOnlyChanged: (value: boolean) => void
}

export function TreeNavigator(props: TreeNavigatorProps): ReactNode {
  const {
    tree,
    isEmpty,
    treeOpen,
    activeProposalId,
    board,
    t,
    onToggleDir,
    onNavigate,
    onOnlyChanged,
  } = props
  const { selectedPath, collapsedDirs, onlyChanged } = board
  const displayedNodes = displayedTreeNodes(board, tree)
  const changedCount = tree?.changedCount ?? 0

  const renderTreeNodes = (nodes: readonly TreeNode[], depth: number): ReactNode => {
    return nodes.map((node) => {
      const openCount = node.openAnnotations ?? 0
      if (node.type === 'DIR') {
        const collapsed = onlyChanged ? false : collapsedDirs.has(node.path)
        const impl = isImplDir(node)
        const dirChanged = node.changedCount ?? 0
        return (
          <div key={node.path}>
            <button
              type="button"
              className={css.treeRow}
              style={{ paddingLeft: `${8 + depth * 14}px` }}
              onClick={() => { onToggleDir(node.path) }}
              title={impl ? t('tree.implTooltip') : node.path}
            >
              <span className={css.treeChevron}>{collapsed ? '▸' : '▾'}</span>
              <span className={css.treeName}>{node.name}/</span>
              {dirChanged > 0 && (
                activeProposalId !== null ? (
                  <span className={css.proposalBadgeDir} title={`${dirChanged} ${t('tree.filterProposalChanged')}`}>
                    ✦{dirChanged}
                  </span>
                ) : (
                  <span className={css.gitBadgeDir} title={`${dirChanged} ${t('tree.filterChanged')}`}>
                    ~{dirChanged}
                  </span>
                )
              )}
              {openCount > 0 && (
                <span className={css.reviewBadgeDir} title={`${openCount} ${t('review.openCount')}`}>
                  {openCount}
                </span>
              )}
              {impl && <span className={css.dirImplTag}>{t('tree.implBadge')}</span>}
            </button>
            {!collapsed && renderTreeNodes(node.children, depth + 1)}
          </div>
        )
      }

      const selected = selectedPath === node.path
      const badge = kindMeta(node.kind)
      const isDeletedInProposal = node.proposalStatus === 'deleted'
      return (
        <button
          key={node.path}
          type="button"
          className={`${css.treeRow} ${selected ? css.treeRowSelected : ''} ${isDeletedInProposal ? css.treeRowDeleted : ''}`}
          style={{ paddingLeft: `${8 + depth * 14}px` }}
          onClick={() => {
            onNavigate(node.path, { pushHistory: true, expandAncestors: false })
          }}
          title={node.path}
        >
          <span className={css.treeChevron}>•</span>
          <span className={css.treeName}>{node.name}</span>
          {node.proposalStatus === 'added' ? (
            <span className={css.proposalBadgeAdded} title={t('evolve.badgeAddedTip')}>
              {t('evolve.badgeAdded')}
            </span>
          ) : node.gitStatus === 'added' && (
            <span className={css.gitBadgeAdded} title={t('diff.fileAdded')}>A</span>
          )}
          {node.proposalStatus === 'modified' ? (
            <span className={css.proposalBadgeModified} title={t('evolve.badgeModifiedTip')}>
              {t('evolve.badgeModified')}
            </span>
          ) : node.gitStatus === 'modified' && (
            <span className={css.gitBadgeModified} title={t('diff.fileModified')}>M</span>
          )}
          {isDeletedInProposal && (
            <span className={css.proposalBadgeDeleted} title={t('evolve.deletedBanner')}>
              {t('evolve.deletedBadge')}
            </span>
          )}
          {openCount > 0 && (
            <span className={css.reviewBadge} title={`${openCount} ${t('review.openCount')}`}>
              {openCount}
            </span>
          )}
          <span className={`${css.kindTag} ${badge.className}`}>{badge.label}</span>
        </button>
      )
    })
  }

  if (!treeOpen) return null
  return (
    <aside className={css.treePane} aria-label={t('tree.title')}>
      <div className={css.treeHeaderRow}>
        <span className={css.treeHeaderTitle}>{t('tree.title')}</span>
        {changedCount > 0 && (
          <div className={css.treeFilterGroup}>
            <button
              type="button"
              className={`${css.treeFilterBtn} ${!onlyChanged ? css.treeFilterBtnActive : ''}`}
              onClick={() => { onOnlyChanged(false) }}
            >
              {t('tree.filterAll')}
            </button>
            <button
              type="button"
              className={`${css.treeFilterBtn} ${onlyChanged ? css.treeFilterBtnActive : ''}`}
              onClick={() => { onOnlyChanged(true) }}
            >
              {activeProposalId !== null ? t('tree.filterProposalChanged') : t('tree.filterChanged')} ({changedCount})
            </button>
          </div>
        )}
      </div>
      <div className={css.treeList}>
        {tree !== null && displayedNodes.length > 0 && renderTreeNodes(displayedNodes, 0)}
        {tree !== null && onlyChanged && displayedNodes.length === 0 && (
          <div className={css.emptyState}>
            <p className={css.emptyBody}>{t('tree.noChanged')}</p>
          </div>
        )}
        {isEmpty && (
          <div className={css.emptyState}>
            <p className={css.emptyBody}>{t('tree.empty.title')}</p>
          </div>
        )}
      </div>
    </aside>
  )
}

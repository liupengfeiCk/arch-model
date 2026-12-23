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

import type { ArchProposalSummary, ArchTree, TreeNode } from './types.ts'

export interface BoardHistory {
  readonly entries: readonly string[]
  readonly index: number
}

export interface BoardState {
  readonly selectedPath: string | null
  readonly collapsedDirs: ReadonlySet<string>
  readonly seenImplDirs: ReadonlySet<string>
  readonly onlyChanged: boolean
  readonly history: BoardHistory
}

export type BoardEvent =
  | { readonly type: 'workspace-switch' }
  | { readonly type: 'tree-arrived'; readonly tree: ArchTree }
  | { readonly type: 'navigate'; readonly path: string; readonly pushHistory?: boolean; readonly expandAncestors?: boolean }
  | { readonly type: 'back' }
  | { readonly type: 'forward' }
  | { readonly type: 'toggle-dir'; readonly path: string }
  | { readonly type: 'set-only-changed'; readonly value: boolean }
  | { readonly type: 'candidate-lens'; readonly proposal: ArchProposalSummary | null }

export interface CandidateLensPlan {
  readonly onlyChanged: boolean
  readonly targetPath: string | null
  readonly notice: 'jumped' | 'no-changes' | null
}

const EMPTY_HISTORY: BoardHistory = { entries: [], index: -1 }

export function createBoardState(): BoardState {
  return {
    selectedPath: null,
    collapsedDirs: new Set(),
    seenImplDirs: new Set(),
    onlyChanged: false,
    history: EMPTY_HISTORY,
  }
}

/** Reset stage: workspace/session switch clears seen impl dirs, collapse, history, filter and selection. */
export function resetBoardState(): BoardState {
  return createBoardState()
}

export function isImplDir(node: TreeNode): boolean {
  return node.type === 'DIR' && node.name.toLowerCase() === 'impl'
}

export function collectDiagramPaths(nodes: readonly TreeNode[]): string[] {
  const result: string[] = []
  const visit = (items: readonly TreeNode[]): void => {
    for (const node of items) {
      if (node.type === 'DIAGRAM') result.push(node.path)
      else visit(node.children)
    }
  }
  visit(nodes)
  return result
}

export function collectImplDirPaths(nodes: readonly TreeNode[]): string[] {
  const dirs: string[] = []
  const visit = (items: readonly TreeNode[]): void => {
    for (const node of items) {
      if (node.type === 'DIR') {
        if (isImplDir(node)) dirs.push(node.path)
        visit(node.children)
      }
    }
  }
  visit(nodes)
  return dirs
}

/**
 * Keep diagrams with repository changes or candidate status (including
 * candidate-evicted `deleted` entries) and the ancestor directories needed
 * to render them.
 */
export function filterChangedTreeNodes(nodes: readonly TreeNode[]): readonly TreeNode[] {
  const filtered: TreeNode[] = []
  for (const node of nodes) {
    if (node.type === 'DIAGRAM') {
      if (node.gitStatus !== undefined || node.proposalStatus !== undefined) filtered.push(node)
    } else {
      const children = filterChangedTreeNodes(node.children)
      if (children.length > 0) filtered.push({ ...node, children })
    }
  }
  return filtered
}

/** Select stage fallback: root context/overview only, then first architecture-layer graph, then first graph. */
export function pickInitialDiagram(nodes: readonly TreeNode[]): string | null {
  const all = collectDiagramPaths(nodes)
  if (all.length === 0) return null
  const rootOverview = all.find(p => p === 'context.mmd' || p === 'overview.mmd')
  if (rootOverview !== undefined) return rootOverview
  const archFirst = all.find(p => !p.split('/').some(seg => seg.toLowerCase() === 'impl'))
  return archFirst ?? all[0]!
}

export function ancestorDirs(diagramPath: string): string[] {
  const parts = diagramPath.split('/')
  if (parts.length <= 1) return []
  const result: string[] = []
  for (let i = 1; i < parts.length; i += 1) result.push(parts.slice(0, i).join('/'))
  return result
}

/** Candidate-lens entry stage: enable changed-only only for a valid proposal with changes. */
export function candidateLensPlan(
  proposal: ArchProposalSummary | null,
  selectedPath: string | null,
): CandidateLensPlan {
  if (proposal === null) return { onlyChanged: false, targetPath: null, notice: null }
  const changed = proposalChangedDiagrams(proposal)
  if (changed.length === 0) {
    return { onlyChanged: false, targetPath: null, notice: 'no-changes' }
  }
  if (selectedPath !== null && changed.includes(selectedPath)) {
    return { onlyChanged: true, targetPath: null, notice: null }
  }
  return { onlyChanged: true, targetPath: changed[0]!, notice: 'jumped' }
}

export function proposalChangedDiagrams(proposal: ArchProposalSummary): readonly string[] {
  const all = [
    ...proposal.modifiedDiagrams,
    ...proposal.addedDiagrams,
    ...proposal.deletedDiagrams,
  ]
  const unique = [...new Set(all)]
  const priority = (path: string): number => {
    const lower = path.toLowerCase()
    const file = lower.slice(lower.lastIndexOf('/') + 1)
    if (file === 'context.mmd') return 0
    if (file === 'domain.mmd') return 1
    if (file.startsWith('class') || file === 'dto.mmd') return 2
    if (file.startsWith('flow')) return 3
    if (file.startsWith('seq')) return 4
    return 5
  }
  return unique.sort((a, b) => (priority(a) - priority(b)) || a.localeCompare(b))
}

export function displayedTreeNodes(state: BoardState, tree: ArchTree | null): readonly TreeNode[] {
  if (tree === null) return []
  if (state.onlyChanged) {
    const filtered = filterChangedTreeNodes(tree.nodes)
    if (filtered.length > 0) return filtered
  }
  return tree.nodes
}

function expandAncestors(collapsed: ReadonlySet<string>, path: string): ReadonlySet<string> {
  const ancestors = ancestorDirs(path)
  if (ancestors.length === 0) return collapsed
  let changed = false
  for (const dir of ancestors) {
    if (collapsed.has(dir)) {
      changed = true
      break
    }
  }
  if (!changed) return collapsed
  const next = new Set(collapsed)
  for (const dir of ancestors) next.delete(dir)
  return next
}

function navigate(state: BoardState, path: string, options?: {
  readonly pushHistory?: boolean
  readonly expandAncestors?: boolean
}): BoardState {
  const collapsedDirs = options?.expandAncestors === false
    ? state.collapsedDirs
    : expandAncestors(state.collapsedDirs, path)
  let history = state.history
  if (options?.pushHistory !== false) {
    const current = history.index >= 0 ? history.entries[history.index] : undefined
    if (current !== path) {
      const trimmed = history.index >= 0 ? history.entries.slice(0, history.index + 1) : []
      const entries = [...trimmed, path]
      history = { entries, index: entries.length - 1 }
    }
  }
  return { ...state, selectedPath: path, collapsedDirs, history }
}

function applyTreeArrival(state: BoardState, tree: ArchTree): BoardState {
  // Collapse stage: first-seen impl/ directories default to collapsed while
  // preserving every user-owned collapse/expand decision.
  const implDirs = collectImplDirPaths(tree.nodes)
  const unseen = implDirs.filter((dir) => !state.seenImplDirs.has(dir))
  const seenImplDirs = unseen.length === 0
    ? state.seenImplDirs
    : new Set([...state.seenImplDirs, ...implDirs])
  let collapsedDirs: ReadonlySet<string> = state.collapsedDirs
  if (unseen.length > 0) {
    const nextCollapsed = new Set(state.collapsedDirs)
    for (const dir of unseen) nextCollapsed.add(dir)
    collapsedDirs = nextCollapsed
  }

  // Filter stage: changed-only stays valid only when changed diagrams exist.
  const hasChanged = filterChangedTreeNodes(tree.nodes).length > 0
  const onlyChanged = state.onlyChanged && hasChanged

  // Select stage: keep the existing path when it still exists, otherwise
  // fall back to root overview -> first architecture-layer diagram -> first.
  const allPaths = collectDiagramPaths(tree.nodes)
  const selectedPath = state.selectedPath !== null && allPaths.includes(state.selectedPath)
    ? state.selectedPath
    : pickInitialDiagram(tree.nodes)

  let history = state.history
  if (selectedPath !== null && history.entries.length === 0) {
    history = { entries: [selectedPath], index: 0 }
  }

  return {
    ...state,
    seenImplDirs,
    collapsedDirs,
    onlyChanged,
    selectedPath,
    history,
  }
}

export function reduceBoardState(state: BoardState, event: BoardEvent): BoardState {
  switch (event.type) {
    case 'workspace-switch':
      return resetBoardState()
    case 'tree-arrived':
      return applyTreeArrival(state, event.tree)
    case 'navigate':
      return navigate(state, event.path, event)
    case 'back': {
      if (state.history.index <= 0) return state
      const index = state.history.index - 1
      const path = state.history.entries[index]
      if (path === undefined) return state
      return {
        ...state,
        selectedPath: path,
        collapsedDirs: expandAncestors(state.collapsedDirs, path),
        history: { ...state.history, index },
      }
    }
    case 'forward': {
      if (state.history.index < 0 || state.history.index >= state.history.entries.length - 1) return state
      const index = state.history.index + 1
      const path = state.history.entries[index]
      if (path === undefined) return state
      return {
        ...state,
        selectedPath: path,
        collapsedDirs: expandAncestors(state.collapsedDirs, path),
        history: { ...state.history, index },
      }
    }
    case 'toggle-dir': {
      const next = new Set(state.collapsedDirs)
      if (next.has(event.path)) next.delete(event.path)
      else next.add(event.path)
      return { ...state, collapsedDirs: next }
    }
    case 'set-only-changed':
      return event.value
        ? { ...state, onlyChanged: true }
        : { ...state, onlyChanged: false }
    case 'candidate-lens': {
      const plan = candidateLensPlan(event.proposal, state.selectedPath)
      if (!plan.onlyChanged) return { ...state, onlyChanged: false }
      const next = { ...state, onlyChanged: true }
      return plan.targetPath !== null
        ? navigate(next, plan.targetPath, { pushHistory: true, expandAncestors: true })
        : next
    }
  }
}

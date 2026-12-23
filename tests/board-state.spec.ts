import { describe, expect, it } from 'vitest'
import {
  candidateLensPlan,
  createBoardState,
  displayedTreeNodes,
  filterChangedTreeNodes,
  pickInitialDiagram,
  reduceBoardState,
  type BoardState,
} from '../src/ui/board-state.ts'
import type { ArchTree, TreeNode } from '../src/dto/view.ts'
import type { ArchProposalSummary as Proposal } from '../src/dto/proposal.ts'

const treeNodes: readonly TreeNode[] = [
  {
    name: 'agent-team',
    path: 'agent-team',
    type: 'DIR',
    children: [
      {
        name: 'impl',
        path: 'agent-team/impl',
        type: 'DIR',
        children: [
          { name: 'flow.mmd', path: 'agent-team/impl/flow.mmd', type: 'DIAGRAM', kind: 'FLOW', children: [] },
        ],
      },
      { name: 'context.mmd', path: 'agent-team/context.mmd', type: 'DIAGRAM', kind: 'OVERVIEW', children: [] },
    ],
  },
  { name: 'context.mmd', path: 'context.mmd', type: 'DIAGRAM', kind: 'OVERVIEW', children: [] },
  { name: 'context-extra.mmd', path: 'context-extra.mmd', type: 'DIAGRAM', kind: 'OVERVIEW', children: [] },
]

const formalTree: ArchTree = {
  rootDir: '/repo/.arch',
  nodes: treeNodes,
  changedCount: 1,
  gitAvailable: true,
}

function proposal(overrides: Partial<Proposal> = {}): Proposal {
  return {
    id: 'p1',
    title: 'p1',
    status: 'draft',
    strategy: 'localize',
    scope: ['agent-team'],
    summary: '',
    complexity: { eliminatedAccidental: [], localizedEssential: [], newAbstractions: [] },
    edgeDecisions: [],
    deletedDiagrams: [],
    modifiedDiagrams: [],
    addedDiagrams: [],
    openAnnotations: 0,
    addedNodes: 0,
    removedNodes: 0,
    ...overrides,
  }
}

describe('TreeNavigator board state (flow-board-state)', () => {
  it('collapses first-seen impl dirs, preserves user collapse and chooses root overview first', () => {
    const initial = reduceBoardState(createBoardState(), { type: 'tree-arrived', tree: formalTree })
    expect(initial.selectedPath).toBe('context.mmd')
    expect(initial.collapsedDirs.has('agent-team/impl')).toBe(true)
    expect(initial.history.entries).toEqual(['context.mmd'])

    const expanded = reduceBoardState(initial, { type: 'toggle-dir', path: 'agent-team/impl' })
    expect(expanded.collapsedDirs.has('agent-team/impl')).toBe(false)
    const arrivedAgain = reduceBoardState(expanded, { type: 'tree-arrived', tree: formalTree })
    expect(arrivedAgain.collapsedDirs.has('agent-team/impl')).toBe(false)
    expect(arrivedAgain.seenImplDirs.has('agent-team/impl')).toBe(true)
  })

  it('keeps selection when present, otherwise falls back root -> arch layer -> first, and resets on workspace switch', () => {
    const selected = reduceBoardState(createBoardState(), {
      type: 'tree-arrived',
      tree: formalTree,
    })
    const navigated = reduceBoardState(selected, {
      type: 'navigate',
      path: 'agent-team/impl/flow.mmd',
      expandAncestors: true,
    })
    expect(navigated.selectedPath).toBe('agent-team/impl/flow.mmd')
    expect(navigated.collapsedDirs.has('agent-team/impl')).toBe(false)
    const truncated = reduceBoardState(navigated, { type: 'back' })
    expect(truncated.selectedPath).toBe('context.mmd')
    const forward = reduceBoardState(truncated, { type: 'forward' })
    expect(forward.selectedPath).toBe('agent-team/impl/flow.mmd')
    const newNav = reduceBoardState(truncated, { type: 'navigate', path: 'context-extra.mmd' })
    expect(newNav.history.index).toBe(1)
    expect(newNav.history.entries[newNav.history.index]).toBe('context-extra.mmd')

    const reset = reduceBoardState(newNav, { type: 'workspace-switch' })
    expect(reset).toEqual(createBoardState())
    expect(pickInitialDiagram(treeNodes)).toBe('context.mmd')
  })

  it('filters only changed diagrams including candidate deleted entries and disables empty filters', () => {
    const candidateTree: ArchTree = {
      rootDir: '/repo/.arch',
      nodes: [
        {
          name: 'old',
          path: 'old',
          type: 'DIR',
          children: [
            { name: 'gone.mmd', path: 'old/gone.mmd', type: 'DIAGRAM', proposalStatus: 'deleted', children: [] },
            { name: 'same.mmd', path: 'old/same.mmd', type: 'DIAGRAM', children: [] },
          ],
        },
      ],
      changedCount: 1,
    }
    const filtered = filterChangedTreeNodes(candidateTree.nodes)
    expect(filtered).toHaveLength(1)
    expect(filtered[0]!.children[0]!.path).toBe('old/gone.mmd')
    const state: BoardState = { ...createBoardState(), onlyChanged: true }
    expect(displayedTreeNodes(state, candidateTree).map(n => n.path)).toEqual(['old'])
    const noChanges = reduceBoardState(
      { ...state, onlyChanged: true },
      { type: 'tree-arrived', tree: { rootDir: '/repo/.arch', nodes: treeNodes } },
    )
    expect(noChanges.onlyChanged).toBe(false)
  })

  it('plans candidate lens changes: valid changes select from changed set, no changes closes filter', () => {
    const p = proposal({ modifiedDiagrams: ['agent-team/context.mmd'], deletedDiagrams: ['agent-team/old.mmd'] })
    const plan = candidateLensPlan(p, 'context.mmd')
    expect(plan.onlyChanged).toBe(true)
    expect(plan.targetPath).toBe('agent-team/context.mmd')
    expect(plan.notice).toBe('jumped')
    expect(candidateLensPlan(p, 'agent-team/context.mmd')).toEqual({
      onlyChanged: true,
      targetPath: null,
      notice: null,
    })
    expect(candidateLensPlan(proposal(), 'context.mmd')).toEqual({
      onlyChanged: false,
      targetPath: null,
      notice: 'no-changes',
    })
    const reduced = reduceBoardState(
      { ...createBoardState(), selectedPath: 'context.mmd' },
      { type: 'candidate-lens', proposal: p },
    )
    expect(reduced.onlyChanged).toBe(true)
    expect(reduced.selectedPath).toBe('agent-team/context.mmd')
  })
})

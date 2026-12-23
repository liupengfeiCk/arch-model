// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createElement } from 'react'
import { TreeNavigator } from '../src/ui/TreeNavigator.tsx'
import { ReviewSurface, useReviewSurfaceState, type ReviewSurfaceState } from '../src/ui/ReviewSurface.tsx'
import { EvolutionLens, useEvolutionLensState } from '../src/ui/EvolutionLens.tsx'
import { BoardClient } from '../src/ui/BoardClient.ts'
import { createBoardState } from '../src/ui/board-state.ts'
import type { ArchAnnotation, ArchAnnotationKind, ArchProposalSummary, ArchTree, Diagram } from '../src/ui/types.ts'
import type { ArchModelLocaleKey } from '../src/ui/locales.ts'

afterEach(() => {
  cleanup()
})

const t = ((key: ArchModelLocaleKey): string => key) as (key: ArchModelLocaleKey) => string

const kindLabels: Record<ArchAnnotationKind, string> = {
  proposal: 'proposal',
  impl: 'impl',
  question: 'question',
  design: 'design',
  commonality: 'commonality',
  accidental: 'accidental',
  drift: 'drift',
}

const authorLabels = { human: 'human', ai: 'ai' }

const tree: ArchTree = {
  rootDir: '/repo/.arch',
  nodes: [
    {
      name: 'flow.mmd',
      path: 'flow.mmd',
      type: 'DIAGRAM',
      kind: 'FLOW',
      children: [],
    },
  ],
}

const annotation: ArchAnnotation = {
  id: 'a1',
  author: 'human',
  kind: 'impl',
  status: 'open',
  targets: ['flow.mmd'],
  message: 'interaction target',
  replies: [{ author: 'human', message: 'reply without line' }],
}

describe('named component interactions', () => {
  it('TreeNavigator dispatches native node clicks through navigation and filter callbacks', () => {
    const onNavigate = vi.fn()
    const onToggleDir = vi.fn()
    const onOnlyChanged = vi.fn()
    render(createElement(TreeNavigator, {
      tree,
      isEmpty: false,
      treeOpen: true,
      activeProposalId: null,
      board: createBoardState(),
      t,
      onToggleDir,
      onNavigate,
      onOnlyChanged,
    }))
    fireEvent.click(screen.getByText('flow.mmd'))
    expect(onNavigate).toHaveBeenCalledWith('flow.mmd', { pushHistory: true, expandAncestors: false })
  })

  it('ReviewSurface composer and panel invoke their real action callbacks', () => {
    const onSave = vi.fn()
    const onCancel = vi.fn()
    const onToggleStatus = vi.fn()
    const onDelete = vi.fn()
    const { unmount } = render(createElement(ReviewSurface, {
      variant: 'composer',
      t,
      kindLabels,
      selectedTargets: [],
      draftKind: 'design',
      draftMessage: 'draft text',
      savingAnnotation: false,
      draftInputRef: { current: null },
      onToggleTarget: vi.fn(),
      onClearTargets: vi.fn(),
      onDraftKindChange: vi.fn(),
      onDraftMessageChange: vi.fn(),
      onDraftKeyDown: vi.fn(),
      onSave,
      onCancel,
    }))
    fireEvent.click(screen.getByText('review.save'))
    expect(onSave).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByText('review.cancel'))
    expect(onCancel).toHaveBeenCalledTimes(1)
    unmount()

    render(createElement(ReviewSurface, {
      variant: 'panel',
      t,
      kindLabels,
      authorLabels,
      openAnnotations: [annotation],
      resolvedAnnotations: [],
      visibleAnnotations: [annotation],
      humanAnnotations: [annotation],
      showResolved: false,
      activeAnnotationId: null,
      expandedReplyBoxId: null,
      replyDraftById: {},
      replyingId: null,
      onClose: vi.fn(),
      onShowResolved: vi.fn(),
      onSendDiagramNotes: vi.fn(),
      onClearResolved: vi.fn(),
      onFocusAnnotation: vi.fn(),
      onReplyDraftChange: vi.fn(),
      onSendReply: vi.fn(),
      onToggleReplyBox: vi.fn(),
      onToggleStatus,
      onDelete,
    }))
    expect(screen.getByText('reply without line')).toBeTruthy()
    fireEvent.click(screen.getByText('review.resolve'))
    expect(onToggleStatus).toHaveBeenCalledWith(annotation)
    fireEvent.click(screen.getByText('review.delete'))
    expect(onDelete).toHaveBeenCalledWith('a1')
  })
})

function proposal(overrides: Partial<ArchProposalSummary> = {}): ArchProposalSummary {
  return {
    id: 'p1',
    title: 'candidate',
    status: 'draft',
    strategy: 'localize',
    scope: [],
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

function renderLens(active: ArchProposalSummary, proposals: readonly ArchProposalSummary[] = [active]) {
  const onDiscardProposal = vi.fn()
  const onConfirmApproveProposal = vi.fn()
  function LensHarness() {
    const lens = useEvolutionLensState()
    return createElement(EvolutionLens, {
      t,
      lens,
      activeProposalId: active.id,
      activeProposal: active,
      proposals,
      scopeChoices: [],
      humanAnnotations: [],
      onToggleEvolveScope: vi.fn(),
      onLaunchEvolution: vi.fn(),
      onSelectLens: vi.fn(),
      onConfirmApproveProposal,
      onDiscardProposal,
      onLocateEdgeDecision: vi.fn(),
      onSetEdgeVerdict: vi.fn(),
      onSendProposalFeedback: vi.fn(),
    })
  }
  const { container } = render(createElement(LensHarness))
  return { container, onDiscardProposal, onConfirmApproveProposal }
}

describe('interaction policy and review cleanup', () => {
  it('clears drafts, selected targets, active selection and popover after annotation success', () => {
    let state!: ReviewSurfaceState
    function ReviewHarness() {
      state = useReviewSurfaceState()
      return null
    }
    render(createElement(ReviewHarness))
    act(() => {
      state.setDraftMessage('draft')
      state.setSelectedTargets(['NodeA'])
      state.setActiveAnnotationId('a1')
      state.setPopoverState({ annotationId: 'a1', left: 10, top: 20 })
      state.setReplyDraftById(() => ({ a1: 'reply draft' }))
      state.setExpandedReplyBoxId('a1')
      state.setReplyingId('a1')
    })
    act(() => { state.clearAfterSuccess() })
    expect(state.draftMessage).toBe('')
    expect(state.selectedTargets).toEqual([])
    expect(state.activeAnnotationId).toBeNull()
    expect(state.popoverState).toBeNull()
    expect(state.replyDraftById).toEqual({})
    expect(state.expandedReplyBoxId).toBeNull()
    expect(state.replyingId).toBeNull()
  })

  it('keeps state intact and reports a failure through BoardClient action policy', async () => {
    let response: unknown = { ok: false, error: { code: 'write-failed', message: 'boom' } }
    const rpc = {
      call: vi.fn(async () => response),
    } as unknown as ConstructorParameters<typeof BoardClient>[0]
    const client = new BoardClient(rpc)
    const notices: string[] = []
    const applied: Diagram[] = []
    let refreshed = 0
    let settled = 0
    const context = { translate: t, showNotice: (message: string) => { notices.push(message) } }
    const diagram = { path: 'context.mmd', mermaid: 'flowchart TD\n  A --> B\n', annotations: [] } as unknown as Diagram

    const failed = await client.runAnnotationAction(
      { workspaceRoot: '/repo' },
      { operation: 'clear-resolved', path: 'context.mmd' },
      {
        context,
        onSuccess: value => { applied.push(value) },
        refreshTree: () => { refreshed += 1 },
        onSettled: () => { settled += 1 },
      },
    )
    expect(failed).toBe(false)
    expect(notices).toEqual(['review.saveErrorboom'])
    expect(applied).toEqual([])
    expect(refreshed).toBe(0)
    expect(settled).toBe(1)

    response = { ok: true, value: diagram }
    const succeeded = await client.runAnnotationAction(
      { workspaceRoot: '/repo' },
      { operation: 'clear-resolved', path: 'context.mmd' },
      {
        context,
        onSuccess: value => { applied.push(value) },
        refreshTree: () => { refreshed += 1 },
        onSettled: () => { settled += 1 },
      },
    )
    expect(succeeded).toBe(true)
    expect(applied).toEqual([diagram])
    expect(refreshed).toBe(1)
    expect(settled).toBe(2)
    expect(notices).toEqual(['review.saveErrorboom'])

    response = { ok: false, error: { code: 'write-failed', message: 'nope' } }
    const discardFailed = await client.runDiscardProposalAction(
      { workspaceRoot: '/repo' },
      'p1',
      { context, onSuccess: vi.fn(), refreshTree: vi.fn(), onSettled: vi.fn() },
    )
    expect(discardFailed).toBe(false)
    expect(notices).toEqual(['review.saveErrorboom', 'evolve.actionErrornope'])
  })

  it('keeps the board unchanged when proposal confirmation is cancelled', () => {
    const { container, onDiscardProposal, onConfirmApproveProposal } = renderLens(proposal())
    fireEvent.click(container.querySelector('[data-arch-approve-btn]')!)
    expect(container.querySelector('[data-arch-approve-confirm]')).toBeTruthy()
    fireEvent.click(screen.getByText('×'))
    expect(onConfirmApproveProposal).not.toHaveBeenCalled()
    expect(onDiscardProposal).not.toHaveBeenCalled()
    expect(container.querySelector('[data-arch-approve-btn]')).toBeTruthy()
  })

  it('routes unconverged approved end-evolution to discard and converged approved to archive', () => {
    const unconverged = renderLens(proposal({ status: 'approved', modifiedDiagrams: ['team/flow.mmd'] }))
    fireEvent.click(unconverged.container.querySelector('[data-arch-discard-btn]')!)
    fireEvent.click(unconverged.container.querySelector('[data-arch-discard-confirm]')!)
    expect(unconverged.onDiscardProposal).toHaveBeenCalledWith(undefined, false)
    cleanup()

    const converged = renderLens(proposal({ status: 'approved' }))
    fireEvent.click(converged.container.querySelector('[data-arch-archive-btn]')!)
    expect(converged.onDiscardProposal).toHaveBeenCalledWith('p1', true)
  })
})

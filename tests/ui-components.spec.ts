import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ClientConnectionRpc } from '@deepseek-ai/dsh-client-connection/client'
import { BoardClient } from '../src/ui/BoardClient.ts'
import { SessionBridge } from '../src/ui/SessionBridge.ts'
import { TreeNavigator } from '../src/ui/TreeNavigator.tsx'
import { ReviewSurface } from '../src/ui/ReviewSurface.tsx'
import { EvolutionLens, type EvolutionLensState } from '../src/ui/EvolutionLens.tsx'
import { DiagramRenderer } from '../src/ui/DiagramRenderer.tsx'
import { createBoardState } from '../src/ui/board-state.ts'
import type { ArchProposalSummary, ArchTree } from '../src/ui/types.ts'
import type { ArchModelLocaleKey } from '../src/ui/locales.ts'

class FakeEventSource {
  static instances: FakeEventSource[] = []
  readonly url: string
  readonly listeners = new Map<string, ((event: Event) => void)[]>()
  closed = false

  constructor(url: string) {
    this.url = url
    FakeEventSource.instances.push(this)
  }

  addEventListener(type: string, listener: (event: Event) => void): void {
    const list = this.listeners.get(type) ?? []
    list.push(listener)
    this.listeners.set(type, list)
  }

  close(): void {
    this.closed = true
  }

  emit(type: string, data?: unknown): void {
    const event = data === undefined
      ? new Event(type)
      : new MessageEvent(type, { data: JSON.stringify(data) })
    for (const listener of this.listeners.get(type) ?? []) listener(event)
  }
}

const originalEventSource = globalThis.EventSource

afterEach(() => {
  globalThis.EventSource = originalEventSource
  FakeEventSource.instances = []
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const t = ((key: ArchModelLocaleKey): string => key) as (key: ArchModelLocaleKey) => string

const tree: ArchTree = {
  rootDir: '/repo/.arch',
  nodes: [
    {
      name: 'flow.mmd',
      path: 'flow.mmd',
      type: 'DIAGRAM',
      kind: 'FLOW',
      children: [],
      proposalStatus: 'modified',
    },
  ],
  changedCount: 1,
}

const proposal: ArchProposalSummary = {
  id: 'p1',
  title: 'Split boundaries',
  status: 'approved',
  strategy: 'localize',
  summary: 'Keep intent at architecture layer',
  modifiedDiagrams: ['flow.mmd'],
  addedDiagrams: [],
  deletedDiagrams: [],
  complexity: {
    eliminatedAccidental: ['dead branch'],
    localizedEssential: ['intent boundary'],
    newAbstractions: [],
  },
  edgeDecisions: [],
}

const lensState: EvolutionLensState = {
  decisionExpanded: true,
  setDecisionExpanded: () => {},
  evolveDrawerOpen: true,
  setEvolveDrawerOpen: () => {},
  evolveScopes: ['flow.mmd'],
  setEvolveScopes: () => {},
  evolveLever: 'question-edge',
  setEvolveLever: () => {},
  evolveIntuition: 'tighten contract',
  setEvolveIntuition: () => {},
  adoptConfirming: false,
  setAdoptConfirming: () => {},
  discardConfirming: false,
  setDiscardConfirming: () => {},
  busyProposalAction: false,
  setBusyProposalAction: () => {},
  updatingEdgeId: null,
  setUpdatingEdgeId: () => {},
}

describe('arch-model named UI component boundaries', () => {
  it('renders TreeNavigator, ReviewSurface, EvolutionLens and DiagramRenderer as real components', () => {
    const treeHtml = renderToStaticMarkup(createElement(TreeNavigator, {
      tree,
      isEmpty: false,
      treeOpen: true,
      activeProposalId: null,
      board: createBoardState(),
      t,
      onToggleDir: () => {},
      onNavigate: () => {},
      onOnlyChanged: () => {},
    }))
    expect(treeHtml).toContain('flow.mmd')
    expect(treeHtml).toContain('tree.filterChanged')

    const panelHtml = renderToStaticMarkup(createElement(ReviewSurface, {
      variant: 'panel',
      t,
      kindLabels: {
        proposal: 'P',
        impl: 'I',
        question: 'Q',
        design: 'D',
        commonality: 'C',
        accidental: 'A',
        drift: 'R',
      },
      authorLabels: { human: 'human', ai: 'ai' },
      openAnnotations: [{
        id: 'a1',
        author: 'human',
        kind: 'impl',
        status: 'open',
        targets: ['flow.mmd'],
        message: 'unique review message',
        replies: [],
        line: 1,
      }],
      resolvedAnnotations: [],
      visibleAnnotations: [{
        id: 'a1',
        author: 'human',
        kind: 'impl',
        status: 'open',
        targets: ['flow.mmd'],
        message: 'unique review message',
        replies: [],
        line: 1,
      }],
      humanAnnotations: [],
      showResolved: false,
      activeAnnotationId: null,
      expandedReplyBoxId: null,
      replyDraftById: {},
      replyingId: null,
      onClose: () => {},
      onShowResolved: () => {},
      onSendDiagramNotes: () => {},
      onClearResolved: () => {},
      onFocusAnnotation: () => {},
      onReplyDraftChange: () => {},
      onSendReply: () => {},
      onToggleReplyBox: () => {},
      onToggleStatus: () => {},
      onDelete: () => {},
    }))
    expect(panelHtml).toContain('unique review message')
    expect(panelHtml).toContain('review.panelTitle')

    const lensHtml = renderToStaticMarkup(createElement(EvolutionLens, {
      t,
      lens: lensState,
      activeProposalId: 'p1',
      activeProposal: proposal,
      proposals: [proposal],
      scopeChoices: ['flow.mmd'],
      humanAnnotations: [],
      onToggleEvolveScope: () => {},
      onLaunchEvolution: () => {},
      onSelectLens: () => {},
      onConfirmApproveProposal: () => {},
      onDiscardProposal: () => {},
      onLocateEdgeDecision: () => {},
      onSetEdgeVerdict: () => {},
      onSendProposalFeedback: () => {},
    }))
    expect(lensHtml).toContain('Split boundaries')
    expect(lensHtml).toContain('evolve.drawerTitle')
    expect(lensHtml).toContain('dead branch')

    const svgHtml = renderToStaticMarkup(createElement(DiagramRenderer, {
      svgMarkup: { __html: '<svg data-test="real-svg"></svg>' },
      annotateMode: false,
      zoom: 1,
      wrapRef: { current: null },
      onClick: () => {},
    }))
    expect(svgHtml).toContain('data-test="real-svg"')
  })

  it('BoardClient owns live frame subscription, strict rejection and selection rebind', () => {
    globalThis.EventSource = FakeEventSource as unknown as typeof EventSource
    const client = new BoardClient({ call: vi.fn() } as unknown as ClientConnectionRpc)
    const trees: ArchTree[] = []
    const errors: string[] = []
    const subscription = client.subscribeChanges(
      { workspaceRoot: '/repo' },
      { onTree: next => trees.push(next), onError: message => errors.push(message) },
      'p1',
    )
    const first = FakeEventSource.instances[0]!
    expect(first.url).toContain('proposalId=p1')
    first.emit('ready', {
      type: 'ready',
      proposalId: 'p1',
      tree: { rootDir: '/repo/.arch', nodes: [], candidateCleared: true },
      candidateInvalid: false,
      candidateCleared: true,
      error: null,
      timestamp: 1,
    })
    expect(trees).toHaveLength(1)
    // Partial legacy frame must not be dispatched.
    first.emit('ready', { type: 'ready', proposalId: 'p1', tree: { rootDir: '/repo/.arch', nodes: [] }, timestamp: 2 })
    expect(trees).toHaveLength(1)
    subscription.rebind('p2')
    expect(FakeEventSource.instances).toHaveLength(2)
    expect(first.closed).toBe(true)
    FakeEventSource.instances[1]!.emit('error', {
      type: 'error',
      proposalId: 'p2',
      tree: null,
      candidateInvalid: false,
      candidateCleared: false,
      error: { code: 'read-failed', message: 'boom' },
      timestamp: 3,
    })
    expect(errors).toEqual(['boom'])
    subscription()
  })

  it('SessionBridge reports delivered sends and clipboard fallback without mutating board state', async () => {
    const notices: string[] = []
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { clipboard: { writeText } })

    const delivered = new SessionBridge(async () => true, 's1', message => notices.push(message), 'copied')
    await delivered.send('prompt one', 'sent')
    expect(notices).toEqual(['sent'])
    expect(writeText).not.toHaveBeenCalled()

    const failed = new SessionBridge(async () => { throw new Error('offline') }, 's1', message => notices.push(message), 'copied')
    await failed.send('prompt two', 'sent')
    expect(notices).toEqual(['sent', 'copied'])
    expect(writeText).toHaveBeenCalledWith('prompt two')
    expect(failed).toBeInstanceOf(SessionBridge)
  })
})

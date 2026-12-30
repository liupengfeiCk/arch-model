/**
 * `ArchWebView`: right-sidebar tab body for `.arch/` directory-tree navigation,
 * live Mermaid diagram visualization with zoom/pan, clickable cross-diagram links,
 * Git-driven visual change highlighting (tree `A`/`M`, node `+`/`~`, line diff),
 * and full-lifecycle threaded collaboration annotations (`%% @review` + `%% @reply`).
 * Mirrors `ArchWebView` in `.arch/arch-model/flow.mmd`, `seq.mmd`, `class.mmd`.
 * @module dsh-harness-arch-model-bundle/ui/ArchWebView
 */

import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react'
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import { ArchDiagramIcon, ChatPanelIcon, EvolveBranchIcon } from './ArchIcon.tsx'
import {
  buildApproveHandoffPrompt,
  buildDiagramNotesFeedbackPrompt,
  buildEvolveLaunchPrompt,
  buildProposalFeedbackPrompt,
  collectHumanAnnotations,
} from './evolve-prompts.ts'
import {
  candidateLensPlan,
  collectDiagramPaths,
} from './board-state.ts'
import { resolveDiagramLink } from './nav-links.ts'
import { selectSessionDirectory } from './session-directory.ts'
import {
  computeAnnotationPopoverAnchor,
  scrollStageToAnnotation,
} from './svg-annotations.ts'
import type { AnnotationMutation } from './wire-client.ts'
import type {
  ArchAnnotation,
  ArchAnnotationKind,
  ArchEdgeDecision,
  ArchEdgeVerdict,
  ArchProposalSummary,
  ArchTree,
  Diagram,
} from './types.ts'
import { proposalEndAction, type BoardClient } from './BoardClient.ts'
import { SessionBridge } from './SessionBridge.ts'
import { TreeNavigator, useTreeNavigator } from './TreeNavigator.tsx'
import { useDiagramRenderer } from './DiagramRenderer.tsx'
import { DiagramStage, useDiagramStageState } from './DiagramStage.tsx'
import {
  DiagramSelection,
  diagramSelectionKey,
  isWholeDiagramSelected,
  nodeSelectionKey,
  selectionTargetsForDiagram,
} from './selection-context.ts'
import { ReviewSurface, useReviewSurfaceState } from './ReviewSurface.tsx'
import { EvolutionLens, useEvolutionLensState } from './EvolutionLens.tsx'
import { AgentChatDock, type AgentChatImageHost, type CompanionChatLegacySlice } from './AgentChatDock.tsx'
import {
  ChatImageLoader,
  type ChatConversationCapability,
  type PendingApprovalDecisionView,
  type PendingInteractionView,
  type PendingQuestionAnswerItemView,
} from './chat-host.ts'
import {
  clampZoom,
  collectScopeChoices,
  defaultScopeForPath,
  MAX_ZOOM,
  MIN_ZOOM,
  ZOOM_STEP,
} from './view-helpers.ts'
import type {} from './locales.ts'
import css from './ArchWebView.module.css'

export interface ArchWebViewInjected {
  readonly wire: BoardClient
  readonly sendToSession?: (sessionId: string, prompt: string, submit?: boolean) => Promise<boolean>
  readonly sendDirectToSession?: (sessionId: string, prompt: string) => Promise<boolean>
  readonly stopSession?: (sessionId: string) => Promise<boolean>
  readonly chatHost?: ArchChatHost
}

export interface ArchChatHost {
  readonly getBinding: (sessionId: string) => SessionBinding | undefined
  readonly probeConversation: () => ChatConversationCapability | null
  readonly pendingInteractions?: {
    readonly getSnapshot: () => ReadonlyMap<string, PendingInteractionView>
    readonly subscribe: (listener: () => void) => () => void
  } | undefined
  readonly submitQuestionAnswer: (
    sessionId: string,
    key: string,
    answers: readonly PendingQuestionAnswerItemView[],
  ) => Promise<void>
  readonly submitApprovalDecision: (
    sessionId: string,
    key: string,
    decision: PendingApprovalDecisionView,
  ) => Promise<void>
  readonly revealMainChat: (sessionId: string) => Promise<{ readonly ok: boolean; readonly error?: string }>
  readonly feedbackAvailable: () => boolean
  readonly openFeedback: (sessionId: string) => Promise<boolean>
}

export type ArchWebViewProps =
  & PropsRuntime<'sidebar.right.pane.tab'>
  & PropsRenderFactories
  & PropsLocale<'archModel'>
  & InjectFace<ArchWebViewInjected>

const EMPTY_PENDING_MAP: ReadonlyMap<string, { readonly key: string; readonly kind: string }> = new Map()
const EMPTY_PENDING_SUBSCRIBE = (_listener: () => void): (() => void) => () => {}

export function ArchWebView(props: ArchWebViewProps): ReactNode {
  const {
    sessionId,
    useSessions,
    useSession,
    useConversation,
    useTabInfo,
    useProjection,
    useAccess,
    wire,
    sendToSession,
    sendDirectToSession,
    stopSession,
    chatHost,
    renderFactorySlot,
    t,
  } = props
  const { tab } = useTabInfo()
  const cwd = useSessions(sessions => selectSessionDirectory(sessions, sessionId))
  const sessionRunning = typeof useSession === 'function' ? useSession(s => s.running) : false
  const sessionRemoved = typeof useSession === 'function' ? useSession(s => s.removed) : false
  const sessionSubagent = typeof useSession === 'function' ? useSession(s => s.subagent) : null
  const pendingSubmissions = typeof useSession === 'function' ? useSession(s => s.pendingSubmissions) : []
  const uploadAllowed = typeof useAccess === 'function' ? useAccess('fileUploads/upload') !== false : true
  const imageLimits = typeof useProjection === 'function'
    ? useProjection('imageLimits' as never) as import('./chat-host.ts').ImageLimitsLike | undefined
    : undefined
  const pendingMap = useSyncExternalStore(
    chatHost?.pendingInteractions?.subscribe ?? EMPTY_PENDING_SUBSCRIBE,
    () => chatHost?.pendingInteractions?.getSnapshot() ?? EMPTY_PENDING_MAP,
    () => EMPTY_PENDING_MAP,
  )
  const pendingInteraction = chatHost?.pendingInteractions === undefined
    ? undefined
    : pendingMap.get(sessionId)
  const chatLegacy = typeof useConversation === 'function'
    ? useConversation((s) => {
        const views = s.views as { get: (target: string) => unknown }
        const chat = views.get('chat') as { readonly legacy?: CompanionChatLegacySlice } | undefined
        return chat?.legacy
      })
    : undefined

  const [chatDockOpen, setChatDockOpen] = useState(false)
  const [chatFocusSignal, setChatFocusSignal] = useState(0)
  const [selection] = useState(() => new DiagramSelection())
  const selectionItems = useSyncExternalStore(
    selection.subscribe,
    selection.getSnapshot,
    selection.getSnapshot,
  )

  const chatBinding = chatHost?.getBinding(sessionId)
  const chatCapability = chatHost?.probeConversation() ?? null
  const chatImageLoader = useMemo(() => (
    chatBinding === undefined
      ? null
      : new ChatImageLoader({ readAttachment: attachment => chatBinding.session.readAttachment(attachment) })
  ), [chatBinding])
  useEffect(() => () => { chatImageLoader?.dispose() }, [chatImageLoader])
  const chatInputBusy = chatCapability !== null && chatBinding !== undefined
    ? ['adjudicating', 'submitting', 'sending', 'unavailable'].includes(chatCapability.readInputPhase(chatBinding))
    : false
  const chatBlocked = chatCapability !== null && chatBinding !== undefined
    ? chatCapability.readComposerBlock(chatBinding)
    : false
  const chatEligible = !sessionRemoved
    && !chatBlocked
    && (sessionSubagent === null || sessionSubagent.address.mode === 'continuable')

  const renderChatImages = useMemo<NonNullable<AgentChatImageHost['renderImages']>>(() => (
    ({ images, loadImage }) => renderFactorySlot(
      'conversation.images.content',
      { images, loadImage, align: 'start', compact: true },
      {
        fallback: (
          <span className={css.chatImageFallback} data-arch-image-unavailable>
            {t('chat.image.displayUnavailable')}
          </span>
        ),
      },
    )
  ), [renderFactorySlot, t])

  const chatImageHost = useMemo<AgentChatImageHost | undefined>(() => {
    if (chatHost === undefined) return undefined
    const host: AgentChatImageHost = {
      capability: chatCapability,
      binding: chatBinding,
      sessionId,
      uploadImages: sessionSubagent === null,
      eligible: chatEligible,
      permission: uploadAllowed,
      busy: chatInputBusy,
      limits: imageLimits,
      loader: chatImageLoader,
      renderImages: renderChatImages,
    }
    return host
  }, [
    chatBinding,
    chatBlocked,
    chatCapability,
    chatEligible,
    chatHost,
    chatImageLoader,
    chatInputBusy,
    imageLimits,
    renderChatImages,
    sessionId,
    sessionSubagent,
    uploadAllowed,
  ])

  const [tree, setTree] = useState<ArchTree | null>(null)
  const [treeLoading, setTreeLoading] = useState(false)
  const [treeError, setTreeError] = useState<string | null>(null)
  const treeRef = useRef<ArchTree | null>(null)
  treeRef.current = tree
  const treeNav = useTreeNavigator()
  const { board, selectedPath } = treeNav
  const { history: navHistory } = board

  // Interactive Architecture Evolution Sandbox states
  const [activeProposalId, setActiveProposalId] = useState<string | null>(null)
  const [pendingFocusTargets, setPendingFocusTargets] = useState<readonly string[] | null>(null)
  const evolutionLens = useEvolutionLensState()
  const {
    setDecisionExpanded,
    evolveDrawerOpen,
    setEvolveDrawerOpen,
    evolveScopes,
    setEvolveScopes,
    evolveLever,
    evolveIntuition,
    setEvolveIntuition,
    setAdoptConfirming,
    setDiscardConfirming,
    busyProposalAction,
    setBusyProposalAction,
    updatingEdgeId,
    setUpdatingEdgeId,
  } = evolutionLens

  const [diagram, setDiagram] = useState<Diagram | null>(null)
  const [diagramLoading, setDiagramLoading] = useState(false)
  const [diagramError, setDiagramError] = useState<string | null>(null)

  const [liveConnected, setLiveConnected] = useState(false)
  const [copied, setCopied] = useState(false)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [navNotice, setNavNotice] = useState<string | null>(null)
  const navNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Review & collaboration annotation states (owned by ReviewSurface).
  const reviewState = useReviewSurfaceState()
  const {
    annotateMode,
    setAnnotateMode,
    selectedTargets,
    setSelectedTargets,
    draftKind,
    setDraftKind,
    draftMessage,
    setDraftMessage,
    savingAnnotation,
    setSavingAnnotation,
    reviewPanelOpen,
    setReviewPanelOpen,
    showResolved,
    setShowResolved,
    activeAnnotationId,
    setActiveAnnotationId,
    popoverState,
    setPopoverState,
    replyDraftById,
    setReplyDraftById,
    replyingId,
    setReplyingId,
    expandedReplyBoxId,
    setExpandedReplyBoxId,
    draftInputRef,
    clearAfterSuccess: clearReviewSurfaceAfterSuccess,
    reset: resetReviewSurface,
  } = reviewState

  // Stage mode/zoom/pan state (owned by DiagramStage).
  const stageState = useDiagramStageState(() => { setPopoverState(null) })
  const {
    viewMode,
    setViewMode,
    showDiffOverlay,
    setShowDiffOverlay,
    zoom,
    setZoom,
    stageRef,
    svgWrapRef,
    targetIndexRef,
    panStateRef,
    handleFitCanvas,
  } = stageState

  const diagramRenderer = useDiagramRenderer(diagram)
  const { svg, syntaxError } = diagramRenderer

  const activeProposalIdRef = useRef<string | null>(null)
  activeProposalIdRef.current = activeProposalId
  const streamSubscriptionRef = useRef<ReturnType<BoardClient['subscribeChanges']> | null>(null)

  const target = useMemo(
    () => ({ sessionId, ...(cwd !== undefined ? { workspaceRoot: cwd } : {}) }),
    [sessionId, cwd],
  )

  const kindLabels = useMemo<Record<ArchAnnotationKind, string>>(() => ({
    proposal: t('review.kind.proposal'),
    impl: t('review.kind.impl'),
    question: t('review.kind.question'),
    design: t('review.kind.design'),
    commonality: t('review.kind.commonality'),
    accidental: t('review.kind.accidental'),
    drift: t('review.kind.drift'),
  }), [t])

  const proposals = useMemo(() => tree?.proposals ?? [], [tree])
  const activeProposal = useMemo<ArchProposalSummary | null>(
    () => (activeProposalId === null ? null : proposals.find(p => p.id === activeProposalId) ?? null),
    [proposals, activeProposalId],
  )
  const scopeChoices = useMemo(
    () => (tree === null ? [] : collectScopeChoices(tree.nodes, selectedPath)),
    [tree, selectedPath],
  )

  const authorLabels = useMemo(() => ({
    human: t('review.author.human'),
    ai: t('review.author.ai'),
  }), [t])

  const diffLabels = useMemo(() => ({
    added: t('diff.nodeAdded'),
    modified: t('diff.nodeModified'),
  }), [t])

  const annotations = useMemo(() => diagram?.annotations ?? [], [diagram])
  const openAnnotations = useMemo(() => annotations.filter(a => a.status === 'open'), [annotations])
  const resolvedAnnotations = useMemo(() => annotations.filter(a => a.status === 'resolved'), [annotations])
  const visibleAnnotations = useMemo(
    () => (showResolved ? annotations : openAnnotations),
    [annotations, openAnnotations, showResolved],
  )
  const openDiagramNotes = useMemo(
    () => openAnnotations.filter(a => a.targets.some(tok => tok.toLowerCase() === 'diagram')),
    [openAnnotations],
  )

  const popoverAnnotation = useMemo(
    () => (popoverState === null ? null : annotations.find(a => a.id === popoverState.annotationId) ?? null),
    [popoverState, annotations],
  )

  const showNavNotice = useCallback((message: string): void => {
    setNavNotice(message)
    if (navNoticeTimerRef.current !== null) clearTimeout(navNoticeTimerRef.current)
    navNoticeTimerRef.current = setTimeout(() => {
      setNavNotice(null)
      navNoticeTimerRef.current = null
    }, 3000)
  }, [])

  useEffect(() => () => {
    if (navNoticeTimerRef.current !== null) clearTimeout(navNoticeTimerRef.current)
  }, [])

  const navigateTo = useCallback((
    nextPath: string,
    options?: { readonly pushHistory?: boolean; readonly expandAncestors?: boolean },
  ): void => {
    treeNav.navigate(nextPath, options)
    setZoom(1)
    setNavNotice(null)
    setActiveAnnotationId(null)
    setPopoverState(null)
    setSelectedTargets([])
    if (stageRef.current !== null) {
      stageRef.current.scrollLeft = 0
      stageRef.current.scrollTop = 0
    }
  }, [treeNav.navigate, setZoom, setActiveAnnotationId, setPopoverState, setSelectedTargets, stageRef])

  const canGoBack = navHistory.index > 0
  const canGoForward = navHistory.index >= 0 && navHistory.index < navHistory.entries.length - 1

  const handleNavBack = useCallback((): void => {
    if (!canGoBack) return
    treeNav.back()
    setZoom(1)
    setNavNotice(null)
    setActiveAnnotationId(null)
    setPopoverState(null)
    setSelectedTargets([])
  }, [canGoBack, treeNav.back, setZoom, setActiveAnnotationId, setPopoverState, setSelectedTargets])

  const handleNavForward = useCallback((): void => {
    if (!canGoForward) return
    treeNav.forward()
    setZoom(1)
    setNavNotice(null)
    setActiveAnnotationId(null)
    setPopoverState(null)
    setSelectedTargets([])
  }, [canGoForward, treeNav.forward, setZoom, setActiveAnnotationId, setPopoverState, setSelectedTargets])

  // Reset state when switching workspace/session target.
  useEffect(() => {
    treeNav.reset()
    setTree(null)
    setTreeError(null)
    setDiagram(null)
    setDiagramError(null)
    setNavNotice(null)
    resetReviewSurface()
    selection.clear()
    setActiveProposalId(null)
    setDecisionExpanded(false)
    setEvolveDrawerOpen(false)
    setAdoptConfirming(false)
    setDiscardConfirming(false)
  }, [target, treeNav.reset, resetReviewSurface, selection, setDecisionExpanded, setEvolveDrawerOpen, setAdoptConfirming, setDiscardConfirming])

  useEffect(() => () => {
    selection.clear()
  }, [selection])

  const fetchTree = useCallback(async (signal?: AbortSignal, overrideProposalId?: string | null): Promise<void> => {
    const pid = overrideProposalId !== undefined ? overrideProposalId : activeProposalIdRef.current
    setTreeLoading(true)
    setTreeError(null)
    try {
      const res = await wire.getTree(target, signal, pid ?? undefined)
      if (signal?.aborted) return
      if (!res.ok || res.value === undefined) {
        const message = res.error?.message ?? 'Failed to load architecture tree.'
        if (treeRef.current === null) setTreeError(message)
        else showNavNotice(message)
        return
      }
      setTree(res.value)
      treeNav.treeArrived(res.value)
    } catch (err) {
      if (signal?.aborted) return
      const message = err instanceof Error ? err.message : String(err)
      if (treeRef.current === null) setTreeError(message)
      else showNavNotice(message)
    } finally {
      if (!signal?.aborted) setTreeLoading(false)
    }
  }, [wire, target, showNavNotice])

  useEffect(() => {
    const ac = new AbortController()
    void fetchTree(ac.signal, null)
    return () => { ac.abort() }
  }, [fetchTree])

  useEffect(
    () => tab.actions.bindCommands({
      refresh: () => {
        void fetchTree()
        setReloadNonce(n => n + 1)
      },
    }),
    [tab.actions, fetchTree],
  )

  useEffect(() => {
    const subscription = wire.subscribeChanges(target, {
      onTree: (nextTree) => {
        // The selected tree arrives with its candidate fallback markers; do
        // not refetch the candidate tree from the client.
        setTree(nextTree)
        setTreeError(null)
        treeNav.treeArrived(nextTree)
        setReloadNonce(n => n + 1)
      },
      onError: (message) => {
        // Keep the current tree, selection, diagram and annotations; surface
        // the classified frame reason without discarding the visible view.
        if (treeRef.current === null) setTreeError(message)
        else showNavNotice(message)
      },
      onStatus: setLiveConnected,
    }, activeProposalIdRef.current)
    streamSubscriptionRef.current = subscription
    return () => {
      if (streamSubscriptionRef.current === subscription) streamSubscriptionRef.current = null
      subscription()
      setLiveConnected(false)
    }
  }, [wire, target, showNavNotice])

  // Selection switches rebind the existing stream; the shared watcher stays alive.
  useEffect(() => {
    streamSubscriptionRef.current?.rebind(activeProposalId)
  }, [activeProposalId])

  // Candidate-invalid / cleared markers switch back to formal selection and
  // recalibrate the current graph + annotations before applying the tree.
  useEffect(() => {
    if (activeProposalId === null || tree === null) return
    if (tree.candidateInvalid !== true && tree.candidateCleared !== true) return
    setActiveProposalId(null)
    setAdoptConfirming(false)
    setDiscardConfirming(false)
    setTree((prev) => {
      if (prev === null) return prev
      const { candidateInvalid: _invalid, candidateCleared: _cleared, ...formal } = prev
      return formal
    })
    treeNav.setOnlyChanged(false)
    showNavNotice(t(tree.candidateInvalid === true
      ? 'evolve.candidateInvalidNotice'
      : 'evolve.candidateClearedNotice'))
  }, [activeProposalId, tree, showNavNotice, t])

  // Auto-open review panel when navigating to a diagram that has open annotations.
  const lastAutoOpenedPathRef = useRef<string | null>(null)
  useEffect(() => {
    if (diagram === null) return
    const hasOpen = diagram.annotations.some(a => a.status === 'open')
    if (hasOpen && lastAutoOpenedPathRef.current !== diagram.path) {
      lastAutoOpenedPathRef.current = diagram.path
      setReviewPanelOpen(true)
    } else if (!hasOpen && lastAutoOpenedPathRef.current !== diagram.path) {
      lastAutoOpenedPathRef.current = diagram.path
    }
  }, [diagram])

  // Fetch selected diagram whenever selection, active proposal, or revision changes.
  useEffect(() => {
    if (selectedPath === null) {
      setDiagram(null)
      setDiagramError(null)
      return
    }

    const ac = new AbortController()
    setDiagramLoading(true)
    setDiagramError(null)

    void wire.getDiagram(target, selectedPath, ac.signal, activeProposalId ?? undefined)
      .then((res) => {
        if (ac.signal.aborted) return
        if (!res.ok || res.value === undefined) {
          setDiagram(null)
          setDiagramError(res.error?.message ?? 'Failed to load diagram.')
          return
        }
        setDiagram(res.value)
      })
      .catch((err) => {
        if (ac.signal.aborted) return
        setDiagram(null)
        setDiagramError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!ac.signal.aborted) setDiagramLoading(false)
      })

    return () => { ac.abort() }
  }, [wire, target, selectedPath, activeProposalId, reloadNonce])

  const openPopoverForAnnotation = useCallback((ann: ArchAnnotation): void => {
    const stage = stageRef.current
    const svgEl = svgWrapRef.current?.querySelector('svg')
    if (stage === null || svgEl === null || svgEl === undefined) return
    const anchor = computeAnnotationPopoverAnchor(stage, svgEl, targetIndexRef.current, ann)
    setPopoverState({ annotationId: ann.id, left: anchor.left, top: anchor.top })
  }, [])

  const focusAnnotation = useCallback((ann: ArchAnnotation, openPopover = true): void => {
    setActiveAnnotationId(ann.id)
    setReviewPanelOpen(true)
    const stage = stageRef.current
    const svgEl = svgWrapRef.current?.querySelector('svg')
    if (stage !== null && svgEl !== null && svgEl !== undefined) {
      scrollStageToAnnotation(stage, svgEl, targetIndexRef.current, ann)
      if (openPopover) {
        // Compute anchor after scroll settles (or immediately if already in view).
        requestAnimationFrame(() => {
          openPopoverForAnnotation(ann)
        })
      }
    }
  }, [openPopoverForAnnotation])

  const handleToggleTargetSelection = useCallback((nodeId: string): void => {
    setSelectedTargets((prev) => {
      const withoutDiagram = prev.filter(item => item.toLowerCase() !== 'diagram')
      if (withoutDiagram.includes(nodeId)) {
        return withoutDiagram.filter(item => item !== nodeId)
      }
      return [...withoutDiagram, nodeId]
    })
    draftInputRef.current?.focus()
  }, [])

  const openExplicitLink = useCallback((href: string): void => {
    if (href.length === 0) return
    const resolved = resolveDiagramLink(href, selectedPath, tree)
    if (resolved.kind === 'diagram') {
      navigateTo(resolved.path, { pushHistory: true, expandAncestors: true })
    } else if (resolved.kind === 'external') {
      if (typeof window !== 'undefined') {
        window.open(resolved.url, '_blank', 'noopener,noreferrer')
      }
    } else {
      showNavNotice(`${t('viewer.nav.missing')}${resolved.rawHref}`)
    }
  }, [selectedPath, tree, navigateTo, showNavNotice, t])

  const firstSelectedLinkHref = useCallback((): string | null => {
    if (selectedPath === null) return null
    const svgEl = svgWrapRef.current?.querySelector('svg')
    if (svgEl === null || svgEl === undefined) return null
    const nodeIds = selectionTargetsForDiagram(selection.getSnapshot(), selectedPath)
    for (const nodeId of nodeIds) {
      for (const el of Array.from(svgEl.querySelectorAll('[data-arch-node-id]'))) {
        if (el.getAttribute('data-arch-node-id') !== nodeId) continue
        const anchor = el.closest('a') ?? el.querySelector('a') ?? el.parentElement?.closest('a') ?? null
        if (anchor !== null) {
          const href = anchor.getAttribute('data-arch-href') ?? anchor.getAttribute('href') ?? anchor.getAttribute('xlink:href') ?? ''
          if (href.length > 0) return href
        }
      }
    }
    return null
  }, [selectedPath, selection, svgWrapRef])

  const handleToggleSelectionNode = useCallback((nodeId: string): void => {
    if (selectedPath === null || nodeId.length === 0) return
    const result = selection.toggleNode(selectedPath, nodeId)
    if (result.limited) showNavNotice(t('selection.limit'))
  }, [selectedPath, selection, showNavNotice, t])

  const handleToggleWholeDiagram = useCallback((): void => {
    if (selectedPath === null) return
    const result = selection.toggleWholeDiagram(selectedPath)
    if (result.limited) showNavNotice(t('selection.limit'))
  }, [selectedPath, selection, showNavNotice, t])

  const handleRemoveCurrentSelection = useCallback((): void => {
    if (selectedPath === null) return
    const snapshot = selection.getSnapshot()
    const nodeIds = selectionTargetsForDiagram(snapshot, selectedPath)
    if (nodeIds.length > 0) {
      selection.remove(nodeSelectionKey(selectedPath, nodeIds[0]!))
      return
    }
    if (isWholeDiagramSelected(snapshot, selectedPath)) {
      selection.remove(diagramSelectionKey(selectedPath))
    }
  }, [selectedPath, selection])

  const handleRemoveSelectionItem = useCallback((key: string): void => {
    selection.remove(key)
  }, [selection])

  const handleClearSelection = useCallback((): void => {
    selection.clear()
  }, [selection])

  const handleDiscussSelection = useCallback((): void => {
    setChatDockOpen(true)
    setChatFocusSignal(prev => prev + 1)
  }, [])

  const handleStageKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>): void => {
    if (!event.altKey || event.key !== 'Enter') return
    const href = firstSelectedLinkHref()
    if (href === null) return
    event.preventDefault()
    event.stopPropagation()
    openExplicitLink(href)
  }, [firstSelectedLinkHref, openExplicitLink])

  const handleSvgClick = useCallback((e: MouseEvent<HTMLDivElement>): void => {
    const rawTarget = e.target instanceof Element
      ? e.target
      : e.target instanceof Node
        ? e.target.parentElement
        : null
    const clickableAnchor = rawTarget?.closest('a, [data-arch-clickable]') ?? null

    if (panStateRef.current.moved) {
      panStateRef.current.moved = false
      // A pan that ends on a link must not fall through to native navigation.
      if (clickableAnchor !== null) {
        e.preventDefault()
        e.stopPropagation()
      }
      return
    }
    if (rawTarget === null) return

    // 1. Clicking an annotation pin badge or multi-node frame pill opens the anchored thread popover.
    const annEl = rawTarget.closest('[data-arch-annotation-id]')
    if (annEl !== null) {
      const annId = annEl.getAttribute('data-arch-annotation-id')
      const matched = annotations.find(a => a.id === annId)
      if (matched !== undefined) {
        e.preventDefault()
        e.stopPropagation()
        if (popoverState?.annotationId === matched.id) {
          setPopoverState(null)
        } else {
          setActiveAnnotationId(matched.id)
          openPopoverForAnnotation(matched)
        }
        return
      }
    }

    // 2. In Annotate Mode, annotation targets retain priority and stay separate
    //    from the explicit discussion selection context.
    if (annotateMode) {
      const nodeEl = rawTarget.closest('[data-arch-node-id]')
      if (nodeEl !== null) {
        const nodeId = nodeEl.getAttribute('data-arch-node-id')
        if (nodeId !== null && nodeId.length > 0) {
          e.preventDefault()
          e.stopPropagation()
          handleToggleTargetSelection(nodeId)
          return
        }
      }
      // Annotate Mode takes priority over navigation: swallow anchor clicks
      // that miss a node so links never escape the in-canvas viewer.
      if (rawTarget.closest('a') !== null) {
        e.preventDefault()
        e.stopPropagation()
      }
      return
    }

    // 3. Explicit jump hit area only: bottom-right ↗ badge.
    const linkHit = rawTarget.closest('[data-arch-link-hit]')
    if (linkHit !== null) {
      e.preventDefault()
      e.stopPropagation()
      openExplicitLink(linkHit.getAttribute('data-arch-link-href') ?? '')
      return
    }

    // 4. Browse-mode node single/double click toggles explicit selection; a
    //    linked node is selected first and never navigates implicitly.
    const nodeEl = rawTarget.closest('[data-arch-node-id]')
    if (nodeEl !== null) {
      const nodeId = nodeEl.getAttribute('data-arch-node-id')
      if (nodeId !== null && nodeId.length > 0) {
        e.preventDefault()
        e.stopPropagation()
        handleToggleSelectionNode(nodeId)
        stageRef.current?.focus({ preventScroll: true })
        return
      }
    }

    // 5. Mermaid anchors are not an implicit jump path; only explicit targets
    //    (↗ badge, action bar, Alt/Option+Enter) may navigate.
    const anchor = rawTarget.closest('a')
    if (anchor !== null) {
      e.preventDefault()
      e.stopPropagation()
      return
    }

    // Clicking empty canvas dismisses open thread popover.
    if (popoverState !== null) {
      setPopoverState(null)
    }
  }, [
    annotations,
    annotateMode,
    popoverState,
    openPopoverForAnnotation,
    handleToggleTargetSelection,
    openExplicitLink,
    handleToggleSelectionNode,
    stageRef,
  ])

  const handleToggleAnnotateMode = useCallback((): void => {
    setAnnotateMode((prev) => {
      const next = !prev
      if (next) {
        setViewMode('visual')
        setPopoverState(null)
      } else {
        setSelectedTargets([])
      }
      return next
    })
  }, [])

  const executeAnnotationAction = useCallback(async (params: {
    readonly mutation: AnnotationMutation
    readonly onApplied?: (diagram: Diagram) => void
    readonly onSettled?: () => void
  }): Promise<void> => {
    if (selectedPath === null) return
    const pid = activeProposalIdRef.current
    const scopedMutation: AnnotationMutation = pid !== null
      ? { ...params.mutation, proposalId: pid }
      : params.mutation
    await wire.runAnnotationAction(target, scopedMutation, {
      context: { translate: t, showNotice: showNavNotice },
      onSuccess: (nextDiagram) => {
        setDiagram(nextDiagram)
        params.onApplied?.(nextDiagram)
      },
      refreshTree: () => fetchTree(),
      onSettled: params.onSettled,
    })
  }, [selectedPath, wire, target, fetchTree, showNavNotice, t])

  const sessionBridge = useMemo(
    () => new SessionBridge(sendToSession, sessionId, showNavNotice, t('evolve.copiedNotice')),
    [sendToSession, sessionId, showNavNotice, t],
  )

  const handleOpenEvolveDrawer = useCallback((): void => {
    setEvolveDrawerOpen((open) => {
      const next = !open
      if (next && tree !== null) {
        setEvolveScopes(defaultScopeForPath(selectedPath, tree.nodes))
      }
      return next
    })
  }, [tree, selectedPath])

  const handleToggleEvolveScope = useCallback((scopePath: string): void => {
    setEvolveScopes(prev => (
      prev.includes(scopePath) ? prev.filter(s => s !== scopePath) : [...prev, scopePath]
    ))
  }, [])

  const humanAnnotations = useMemo(() => collectHumanAnnotations(annotations), [annotations])

  const handleLaunchEvolution = useCallback(async (): Promise<void> => {
    const prompt = buildEvolveLaunchPrompt({
      scopes: evolveScopes,
      lever: evolveLever,
      intuition: evolveIntuition,
      currentDiagramPath: selectedPath,
      currentHumanAnnotations: humanAnnotations,
    })
    setEvolveDrawerOpen(false)
    setEvolveIntuition('')
    await sessionBridge.send(prompt, t('evolve.sentNotice'))
  }, [evolveScopes, evolveLever, evolveIntuition, selectedPath, humanAnnotations, sessionBridge.send, t])

  const handleSelectLens = useCallback((nextProposalId: string | null): void => {
    setActiveProposalId(nextProposalId)
    setAdoptConfirming(false)
    setDiscardConfirming(false)
    setPendingFocusTargets(null)
    setPopoverState(null)
    setDecisionExpanded(false)
    if (nextProposalId !== null) {
      const prop = proposals.find(p => p.id === nextProposalId)
      const plan = candidateLensPlan(prop ?? null, selectedPath)
      treeNav.setOnlyChanged(plan.onlyChanged)
      if (plan.targetPath !== null) {
        navigateTo(plan.targetPath, { pushHistory: true, expandAncestors: true })
        showNavNotice(`${t('evolve.autoJumpedNotice')}.arch/${plan.targetPath}`)
      } else if (plan.notice === 'no-changes') {
        showNavNotice(t('evolve.noChangesNotice'))
      }
    } else {
      treeNav.setOnlyChanged(false)
    }
  }, [proposals, selectedPath, navigateTo, showNavNotice, t])

  const handleSetEdgeVerdict = useCallback(async (edgeId: string, verdict: ArchEdgeVerdict): Promise<void> => {
    if (activeProposalId === null || updatingEdgeId !== null) return
    setUpdatingEdgeId(edgeId)
    await wire.runSetEdgeVerdictAction(target, activeProposalId, edgeId, verdict, {
      context: { translate: t, showNotice: showNavNotice },
      refreshTree: () => fetchTree(undefined, activeProposalId),
      onSettled: () => setUpdatingEdgeId(null),
    })
  }, [activeProposalId, updatingEdgeId, wire, target, fetchTree, showNavNotice, t])

  const handleLocateEdgeDecision = useCallback((edge: ArchEdgeDecision): void => {
    setViewMode('visual')
    if (edge.diagram.length > 0) {
      const allPaths = tree !== null ? collectDiagramPaths(tree.nodes) : []
      let targetPath: string | null = allPaths.includes(edge.diagram) ? edge.diagram : null
      if (targetPath === null && activeProposal !== null) {
        for (const sc of activeProposal.scope) {
          const cleanScope = sc.replace(/^\/+|\/+$/g, '')
          if (cleanScope.length === 0) continue
          const prefixed = `${cleanScope}/${edge.diagram}`
          if (allPaths.includes(prefixed)) {
            targetPath = prefixed
            break
          }
        }
      }
      if (targetPath === null) {
        showNavNotice(`${t('viewer.nav.missing')}.arch/${edge.diagram}`)
        return
      }
      if (targetPath !== selectedPath) {
        navigateTo(targetPath, { pushHistory: true, expandAncestors: true })
      }
    }
    setPendingFocusTargets(edge.targets.length > 0 ? edge.targets : null)
  }, [tree, activeProposal, selectedPath, navigateTo, showNavNotice, t])

  const handleSendProposalFeedback = useCallback(async (): Promise<void> => {
    if (activeProposal === null) return
    const prompt = buildProposalFeedbackPrompt({
      proposal: activeProposal,
      currentDiagramPath: selectedPath,
      humanAnnotations,
    })
    await sessionBridge.send(prompt, t('evolve.sentNotice'))
  }, [activeProposal, selectedPath, humanAnnotations, sessionBridge.send, t])

  const handleSendDiagramNotes = useCallback(async (): Promise<void> => {
    if (selectedPath === null || humanAnnotations.length === 0) return
    const prompt = buildDiagramNotesFeedbackPrompt({
      diagramPath: selectedPath,
      proposalId: activeProposalId,
      humanAnnotations,
    })
    await sessionBridge.send(prompt, t('evolve.sentNotice'))
  }, [selectedPath, activeProposalId, humanAnnotations, sessionBridge.send, t])

  const handleConfirmApproveProposal = useCallback(async (): Promise<void> => {
    if (activeProposalId === null || busyProposalAction) return
    setBusyProposalAction(true)
    await wire.runApproveProposalAction(target, activeProposalId, {
      context: { translate: t, showNotice: showNavNotice },
      onSuccess: () => { setAdoptConfirming(false) },
      refreshTree: async (result) => {
        await fetchTree(undefined, activeProposalId)
        setReloadNonce(n => n + 1)
        await sessionBridge.send(buildApproveHandoffPrompt(result), t('evolve.approvedNotice'))
      },
      onSettled: () => setBusyProposalAction(false),
    })
  }, [activeProposalId, busyProposalAction, wire, target, fetchTree, sessionBridge.send, showNavNotice, t])

  const handleDiscardProposal = useCallback(async (proposalIdToDrop?: string, isArchive = false): Promise<void> => {
    if (busyProposalAction) return
    const archiveNotice = isArchive && proposalIdToDrop !== undefined && proposalEndAction(activeProposal) === 'archive'
    setBusyProposalAction(true)
    await wire.runDiscardProposalAction(target, proposalIdToDrop, {
      context: { translate: t, showNotice: showNavNotice },
      onSuccess: () => {
        setDiscardConfirming(false)
        setAdoptConfirming(false)
      },
      refreshTree: async () => {
        if (proposalIdToDrop === undefined || proposalIdToDrop === activeProposalId) {
          setActiveProposalId(null)
          treeNav.setOnlyChanged(false)
          setDecisionExpanded(false)
          await fetchTree(undefined, null)
        } else {
          await fetchTree(undefined, activeProposalId)
        }
        setReloadNonce(n => n + 1)
        showNavNotice(archiveNotice ? t('evolve.archivedNotice') : t('evolve.discardedNotice'))
      },
      onSettled: () => setBusyProposalAction(false),
    })
  }, [busyProposalAction, activeProposal, activeProposalId, wire, target, fetchTree, showNavNotice, t])

  const handleSaveAnnotation = useCallback(async (): Promise<void> => {
    if (selectedPath === null || savingAnnotation) return
    const trimmed = draftMessage.trim()
    if (trimmed.length === 0) return
    const targets = selectedTargets.length > 0 ? [...selectedTargets] : ['diagram']
    setSavingAnnotation(true)
    await executeAnnotationAction({
      mutation: {
        operation: 'add',
        path: selectedPath,
        input: {
          author: 'human',
          kind: draftKind,
          targets,
          message: trimmed,
        },
      },
      onApplied: () => {
        setReviewPanelOpen(true)
        clearReviewSurfaceAfterSuccess()
      },
      onSettled: () => setSavingAnnotation(false),
    })
  }, [selectedPath, savingAnnotation, draftMessage, selectedTargets, draftKind, executeAnnotationAction, clearReviewSurfaceAfterSuccess])

  const handleSendReply = useCallback(async (annotationId: string): Promise<void> => {
    if (selectedPath === null || replyingId !== null) return
    const draft = (replyDraftById[annotationId] ?? '').trim()
    if (draft.length === 0) return
    setReplyingId(annotationId)
    await executeAnnotationAction({
      mutation: {
        operation: 'reply',
        path: selectedPath,
        id: annotationId,
        input: {
          author: 'human',
          message: draft,
        },
      },
      onApplied: () => {
        clearReviewSurfaceAfterSuccess()
      },
      onSettled: () => setReplyingId(null),
    })
  }, [selectedPath, replyingId, replyDraftById, executeAnnotationAction, clearReviewSurfaceAfterSuccess])

  const handleDraftKeyDown = useCallback((e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void handleSaveAnnotation()
    } else if (e.key === 'Escape') {
      setAnnotateMode(false)
      setSelectedTargets([])
    }
  }, [handleSaveAnnotation])

  const handleToggleAnnotationStatus = useCallback(async (ann: ArchAnnotation): Promise<void> => {
    if (selectedPath === null) return
    const nextStatus = ann.status === 'open' ? 'resolved' : 'open'
    await executeAnnotationAction({
      mutation: {
        operation: 'set-status',
        path: selectedPath,
        id: ann.id,
        status: nextStatus,
      },
      onApplied: () => clearReviewSurfaceAfterSuccess(),
    })
  }, [selectedPath, executeAnnotationAction, clearReviewSurfaceAfterSuccess])

  const handleDeleteAnnotation = useCallback(async (annId: string): Promise<void> => {
    if (selectedPath === null) return
    await executeAnnotationAction({
      mutation: {
        operation: 'delete',
        path: selectedPath,
        id: annId,
      },
      onApplied: () => clearReviewSurfaceAfterSuccess(),
    })
  }, [selectedPath, executeAnnotationAction, clearReviewSurfaceAfterSuccess])

  const handleClearResolved = useCallback(async (): Promise<void> => {
    if (selectedPath === null) return
    await executeAnnotationAction({
      mutation: {
        operation: 'clear-resolved',
        path: selectedPath,
      },
      onApplied: () => clearReviewSurfaceAfterSuccess(),
    })
  }, [selectedPath, executeAnnotationAction, clearReviewSurfaceAfterSuccess])

  const handleSendCompanionChat = useCallback(async (prompt: string): Promise<boolean> => {
    if (sendDirectToSession !== undefined) {
      return await sendDirectToSession(sessionId, prompt)
    }
    if (sendToSession !== undefined) {
      return await sendToSession(sessionId, prompt, true)
    }
    return false
  }, [sendDirectToSession, sendToSession, sessionId])

  const handleStopCompanionSession = useCallback(async (): Promise<boolean> => {
    if (stopSession === undefined) return false
    return await stopSession(sessionId)
  }, [sessionId, stopSession])

  const currentSelectionNodeIds = useMemo(
    () => selectionTargetsForDiagram(selectionItems, selectedPath),
    [selectionItems, selectedPath],
  )
  const currentWholeSelected = useMemo(
    () => isWholeDiagramSelected(selectionItems, selectedPath),
    [selectionItems, selectedPath],
  )
  const selectionBar = currentSelectionNodeIds.length > 0 || currentWholeSelected ? (
    <div className={css.selectionBar} data-arch-selection-bar>
      <span className={css.selectionBarLabel}>
        {currentSelectionNodeIds.length > 0
          ? `${t('selection.nodes')}: ${currentSelectionNodeIds.slice(0, 3).join(', ')}${currentSelectionNodeIds.length > 3 ? ' +' + (currentSelectionNodeIds.length - 3) : ''}`
          : t('selection.whole')}
      </span>
      <button
        type="button"
        className={css.selectionBarBtn}
        data-arch-action-open-link
        disabled={currentSelectionNodeIds.length === 0}
        onClick={() => {
          const href = firstSelectedLinkHref()
          if (href !== null) openExplicitLink(href)
          else showNavNotice(`${t('viewer.nav.missing')}↗`)
        }}
      >
        {t('selection.openLink')}
      </button>
      <button
        type="button"
        className={css.selectionBarBtn}
        data-arch-action-discuss
        onClick={handleDiscussSelection}
      >
        {t('selection.discuss')}
      </button>
      <button
        type="button"
        className={css.selectionBarBtn}
        data-arch-action-remove
        onClick={handleRemoveCurrentSelection}
      >
        {t('selection.remove')}
      </button>
      <button
        type="button"
        className={css.selectionBarBtn}
        data-arch-action-whole
        onClick={handleToggleWholeDiagram}
      >
        {currentWholeSelected ? t('selection.removeWhole') : t('selection.addWhole')}
      </button>
    </div>
  ) : null

  const handleCopySource = useCallback((): void => {
    if (diagram === null || typeof navigator === 'undefined' || !navigator.clipboard) return
    void navigator.clipboard.writeText(diagram.mermaid).then(() => {
      setCopied(true)
      setTimeout(() => { setCopied(false) }, 1500)
    })
  }, [diagram])

  const isEmpty = tree !== null && tree.nodes.length === 0
  const hasDiff = diagram?.diff !== undefined && diagram.diff.fileStatus !== 'unchanged'

  if (cwd === undefined && tree === null && !treeLoading && treeError !== null) {
    return (
      <div className={css.root} data-arch-model-view>
        <div className={css.emptyState}>
          <ArchDiagramIcon size={28} />
          <p className={css.emptyTitle}>{t('viewer.noWorkspace')}</p>
        </div>
      </div>
    )
  }

  return (
    <div className={css.root} data-arch-model-view>
      <div className={css.toolbar}>
        <div className={css.toolbarGroup}>
          <button
            type="button"
            className={`${css.btn} ${treeNav.treeOpen ? css.btnActive : ''}`}
            onClick={() => { treeNav.setTreeOpen(open => !open) }}
            title={t('tree.toggle')}
          >
            ☰
          </button>
          <button
            type="button"
            className={css.btn}
            onClick={handleNavBack}
            disabled={!canGoBack}
            title={t('viewer.nav.back')}
          >
            ←
          </button>
          <button
            type="button"
            className={css.btn}
            onClick={handleNavForward}
            disabled={!canGoForward}
            title={t('viewer.nav.forward')}
          >
            →
          </button>
          <span
            className={`${css.liveDot} ${liveConnected ? css.liveDotOn : ''}`}
            title={t(liveConnected ? 'viewer.live.on' : 'viewer.live.off')}
          />
          <span className={css.pathBreadcrumb} title={selectedPath ?? tree?.rootDir ?? ''}>
            {selectedPath !== null ? `.arch/${selectedPath}` : '.arch/'}
          </span>
          {hasDiff && diagram?.diff && (
            <span
              className={diagram.diff.fileStatus === 'added' ? css.toolbarDiffAdded : css.toolbarDiffModified}
              title={diagram.diff.fileStatus === 'added' ? t('diff.fileAdded') : t('diff.fileModified')}
            >
              {diagram.diff.fileStatus === 'added' ? 'A' : 'M'}
            </span>
          )}
        </div>

        <div className={css.toolbarGroup}>
          <div className={css.segmented}>
            <button
              type="button"
              className={`${css.segBtn} ${viewMode === 'visual' ? css.segBtnActive : ''}`}
              onClick={() => { setViewMode('visual') }}
            >
              {t('viewer.mode.visual')}
            </button>
            <button
              type="button"
              className={`${css.segBtn} ${viewMode === 'source' ? css.segBtnActive : ''}`}
              onClick={() => { setViewMode('source') }}
            >
              {t('viewer.mode.source')}
            </button>
            <button
              type="button"
              className={`${css.segBtn} ${viewMode === 'diff' ? css.segBtnActive : ''}`}
              onClick={() => { setViewMode('diff') }}
            >
              {t('viewer.mode.diff')}
              {hasDiff && <span className={css.diffDot} />}
            </button>
          </div>

          {diagram !== null && syntaxError === null && (
            <>
              {hasDiff && viewMode === 'visual' && (
                <button
                  type="button"
                  className={`${css.btn} ${showDiffOverlay ? css.btnDiffActive : ''}`}
                  onClick={() => { setShowDiffOverlay(v => !v) }}
                  title={t('diff.toggleTooltip')}
                >
                  Δ {t('diff.toggle')}
                </button>
              )}
              <button
                type="button"
                className={`${css.btn} ${annotateMode ? css.btnAnnotateActive : ''}`}
                onClick={handleToggleAnnotateMode}
                title={t('review.annotateTooltip')}
              >
                ✎ {t('review.annotate')}
              </button>
              <button
                type="button"
                className={`${css.btn} ${reviewPanelOpen ? css.btnActive : ''}`}
                onClick={() => { setReviewPanelOpen(open => !open) }}
                title={t('review.panelTitle')}
              >
                {t('review.panel')}
                {openAnnotations.length > 0 && (
                  <span className={css.toolbarCountBadge}>{openAnnotations.length}</span>
                )}
              </button>
            </>
          )}

          {viewMode === 'visual' && (
            <>
              <button
                type="button"
                className={css.btn}
                onClick={() => { setZoom(z => clampZoom(z - ZOOM_STEP)) }}
                disabled={zoom <= MIN_ZOOM || svg === null}
                title={t('viewer.zoom.out')}
              >
                −
              </button>
              <button
                type="button"
                className={css.btn}
                onClick={() => { setZoom(1) }}
                disabled={svg === null}
                title={t('viewer.zoom.reset')}
              >
                <span className={css.zoomLabel}>{Math.round(zoom * 100)}%</span>
              </button>
              <button
                type="button"
                className={css.btn}
                onClick={() => { setZoom(z => clampZoom(z + ZOOM_STEP)) }}
                disabled={zoom >= MAX_ZOOM || svg === null}
                title={t('viewer.zoom.in')}
              >
                +
              </button>
              <button
                type="button"
                className={css.btn}
                onClick={handleFitCanvas}
                disabled={svg === null}
                title={t('viewer.zoom.fit')}
              >
                {t('viewer.zoom.fit')}
              </button>
            </>
          )}

          {!isEmpty && (
            <button
              type="button"
              className={`${css.btn} ${css.btnEvolve} ${evolveDrawerOpen ? css.btnEvolveActive : ''}`}
              onClick={handleOpenEvolveDrawer}
              title={t('evolve.buttonTooltip')}
              data-arch-evolve-btn
            >
              <EvolveBranchIcon size={13} />
              <span>{t('evolve.button')}</span>
            </button>
          )}

          <button
            type="button"
            className={`${css.btn} ${css.btnChatDock} ${chatDockOpen ? css.btnChatDockActive : ''}`}
            onClick={() => { setChatDockOpen(open => !open) }}
            title={t('chat.buttonTooltip')}
            data-arch-chat-toggle-btn
          >
            <ChatPanelIcon size={13} />
            <span>{t('chat.button')}</span>
            {sessionRunning && <span className={css.chatToolbarDot} />}
          </button>

          {diagram !== null && (
            <button type="button" className={css.btn} onClick={handleCopySource}>
              {t(copied ? 'viewer.copied' : 'viewer.copySource')}
            </button>
          )}

          <button
            type="button"
            className={css.btn}
            onClick={() => {
              void fetchTree()
              setReloadNonce(n => n + 1)
            }}
            title={t('viewer.refresh')}
          >
            ↻
          </button>
        </div>
      </div>

      <EvolutionLens
        t={t}
        lens={evolutionLens}
        activeProposalId={activeProposalId}
        activeProposal={activeProposal}
        proposals={proposals}
        scopeChoices={scopeChoices}
        humanAnnotations={humanAnnotations}
        onToggleEvolveScope={handleToggleEvolveScope}
        onLaunchEvolution={() => { void handleLaunchEvolution() }}
        onSelectLens={handleSelectLens}
        onConfirmApproveProposal={() => { void handleConfirmApproveProposal() }}
        onDiscardProposal={(proposalId, archive) => { void handleDiscardProposal(proposalId, archive) }}
        onLocateEdgeDecision={handleLocateEdgeDecision}
        onSetEdgeVerdict={(edgeId, verdict) => { void handleSetEdgeVerdict(edgeId, verdict) }}
        onSendProposalFeedback={() => { void handleSendProposalFeedback() }}
      />

      <div className={css.body}>
        <TreeNavigator
          tree={tree}
          isEmpty={isEmpty}
          treeOpen={treeNav.treeOpen}
          activeProposalId={activeProposalId}
          board={board}
          t={t}
          onToggleDir={treeNav.toggleDir}
          onNavigate={navigateTo}
          onOnlyChanged={treeNav.setOnlyChanged}
        />

        <DiagramStage
          t={t}
          isEmpty={isEmpty}
          treeError={treeError}
          selectedPath={selectedPath}
          treeLoading={treeLoading}
          diagramError={diagramError}
          diagramLoading={diagramLoading}
          diagram={diagram}
          navNotice={navNotice}
          activeProposal={activeProposal}
          annotateMode={annotateMode}
          state={stageState}
          renderer={diagramRenderer}
          annotation={{
            svg,
            tree,
            selectedPath,
            annotations,
            openDiagramNotes,
            showResolved,
            activeAnnotationId,
            selectedTargets,
            contextSelectionTargets: currentSelectionNodeIds,
            wholeDiagramSelected: currentWholeSelected,
            annotateMode,
            pendingFocusTargets,
            kindLabels,
            authorLabels,
            diff: diagram?.diff,
            showDiffOverlay,
            diffLabels,
            zoom,
            stageRef,
            svgWrapRef,
            targetIndexRef,
            focusAnnotation,
            t,
          }}
          reviewComposer={(
            <ReviewSurface
              variant="composer"
              t={t}
              kindLabels={kindLabels}
              selectedTargets={selectedTargets}
              draftKind={draftKind}
              draftMessage={draftMessage}
              savingAnnotation={savingAnnotation}
              draftInputRef={draftInputRef}
              onToggleTarget={handleToggleTargetSelection}
              onClearTargets={() => { setSelectedTargets([]) }}
              onDraftKindChange={setDraftKind}
              onDraftMessageChange={setDraftMessage}
              onDraftKeyDown={handleDraftKeyDown}
              onSave={() => { void handleSaveAnnotation() }}
              onCancel={() => {
                setAnnotateMode(false)
                setSelectedTargets([])
              }}
            />
          )}
          reviewPopover={popoverState !== null && popoverAnnotation !== null ? (
            <ReviewSurface
              variant="popover"
              t={t}
              kindLabels={kindLabels}
              authorLabels={authorLabels}
              popoverState={popoverState}
              annotation={popoverAnnotation}
              replyDraftById={replyDraftById}
              replyingId={replyingId}
              onClose={() => { setPopoverState(null) }}
              onReplyDraftChange={(id, value) => {
                setReplyDraftById(prev => ({ ...prev, [id]: value }))
              }}
              onSendReply={(id) => { void handleSendReply(id) }}
              onToggleStatus={(ann) => { void handleToggleAnnotationStatus(ann) }}
              onDelete={(id) => { void handleDeleteAnnotation(id) }}
            />
          ) : null}
          reviewPanel={reviewPanelOpen ? (
            <ReviewSurface
              variant="panel"
              t={t}
              kindLabels={kindLabels}
              authorLabels={authorLabels}
              openAnnotations={openAnnotations}
              resolvedAnnotations={resolvedAnnotations}
              visibleAnnotations={visibleAnnotations}
              humanAnnotations={humanAnnotations}
              showResolved={showResolved}
              activeAnnotationId={activeAnnotationId}
              expandedReplyBoxId={expandedReplyBoxId}
              replyDraftById={replyDraftById}
              replyingId={replyingId}
              onClose={() => { setReviewPanelOpen(false) }}
              onShowResolved={setShowResolved}
              onSendDiagramNotes={() => { void handleSendDiagramNotes() }}
              onClearResolved={() => { void handleClearResolved() }}
              onFocusAnnotation={focusAnnotation}
              onReplyDraftChange={(id, value) => {
                setReplyDraftById(prev => ({ ...prev, [id]: value }))
              }}
              onSendReply={(id) => { void handleSendReply(id) }}
              onToggleReplyBox={(id) => {
                setExpandedReplyBoxId(prev => (prev === id ? null : id))
              }}
              onToggleStatus={(ann) => { void handleToggleAnnotationStatus(ann) }}
              onDelete={(id) => { void handleDeleteAnnotation(id) }}
            />
          ) : null}
          handleSvgClick={handleSvgClick}
          handleStageKeyDown={handleStageKeyDown}
          selectionBar={selectionBar}
          wholeDiagramSelected={currentWholeSelected}
          navigateTo={navigateTo}
        />

        {chatDockOpen && (
          <AgentChatDock
            sessionId={sessionId}
            running={sessionRunning}
            legacy={chatLegacy}
            focus={{
              diagramPath: selectedPath,
              selectedTargets: [],
              selectionItems,
              activeProposalId,
              diagramMermaid: diagram?.mermaid ?? null,
            }}
            wire={wire}
            onSendMessage={handleSendCompanionChat}
            onStopSession={stopSession !== undefined ? handleStopCompanionSession : undefined}
            onClose={() => { setChatDockOpen(false) }}
            focusSignal={chatFocusSignal}
            onRemoveSelection={handleRemoveSelectionItem}
            onClearSelection={handleClearSelection}
            imageHost={chatImageHost}
            pendingInteraction={pendingInteraction}
            pendingSubmissions={pendingSubmissions}
            onSubmitQuestionAnswer={chatHost === undefined
              ? undefined
              : (key, answers) => chatHost.submitQuestionAnswer(sessionId, key, answers)}
            onSubmitApprovalDecision={chatHost === undefined
              ? undefined
              : (key, decision) => chatHost.submitApprovalDecision(sessionId, key, decision)}
            onRevealMainChat={chatHost === undefined
              ? undefined
              : () => chatHost.revealMainChat(sessionId)}
            feedback={chatHost === undefined
              ? undefined
              : {
                  available: chatHost.feedbackAvailable(),
                  open: () => chatHost.openFeedback(sessionId),
                }}
            t={t}
          />
        )}
      </div>
    </div>
  )
}

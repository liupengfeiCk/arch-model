/**
 * `ArchWebView`: right-sidebar tab body for `.arch/` directory-tree navigation,
 * live Mermaid diagram visualization with zoom/pan, clickable cross-diagram links,
 * Git-driven visual change highlighting (tree `A`/`M`, node `+`/`~`, line diff),
 * and full-lifecycle threaded collaboration annotations (`%% @review` + `%% @reply`).
 * Mirrors `ArchWebView` in `.arch/arch-model/flow.mmd`, `seq.mmd`, `class.mmd`.
 * @module dsh-harness-arch-model-bundle/ui/ArchWebView
 */

import { selectSessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type WheelEvent,
} from 'react'
import { ArchDiagramIcon } from './ArchIcon.tsx'
import { renderMermaidDiagram } from './mermaid-render.ts'
import { ancestorDirs, findImplicitDiagramTarget, resolveDiagramLink } from './nav-links.ts'
import {
  computeAnnotationPopoverAnchor,
  renderSvgAnnotationOverlays,
  scrollStageToAnnotation,
  stampInteractiveTargets,
} from './svg-annotations.ts'
import type { AnnotationMutation, ArchModelWireClient } from './wire-client.ts'
import type {
  ArchAnnotation,
  ArchAnnotationKind,
  ArchTree,
  Diagram,
  DiagramKind,
  TreeNode,
} from './types.ts'
import type {} from './locales.ts'
import css from './ArchWebView.module.css'

export interface ArchWebViewInjected {
  readonly wire: ArchModelWireClient
}

export type ArchWebViewProps =
  & PropsRuntime<'sidebar.right.pane.tab'>
  & PropsLocale<'archModel'>
  & InjectFace<ArchWebViewInjected>

const MIN_ZOOM = 0.25
const MAX_ZOOM = 3
const ZOOM_STEP = 0.15
const FIT_MIN_ZOOM = 0.75

const ANNOTATION_KINDS: readonly ArchAnnotationKind[] = [
  'proposal',
  'impl',
  'question',
  'design',
  'commonality',
  'drift',
]

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100))
}

function collectDiagramPaths(nodes: readonly TreeNode[]): string[] {
  const result: string[] = []
  const visit = (items: readonly TreeNode[]): void => {
    for (const node of items) {
      if (node.type === 'DIAGRAM') {
        result.push(node.path)
      } else {
        visit(node.children)
      }
    }
  }
  visit(nodes)
  return result
}

function isImplDir(node: TreeNode): boolean {
  return node.type === 'DIR' && node.name.toLowerCase() === 'impl'
}

function collectImplDirPaths(nodes: readonly TreeNode[]): string[] {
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

function filterChangedTreeNodes(nodes: readonly TreeNode[]): readonly TreeNode[] {
  const filtered: TreeNode[] = []
  for (const node of nodes) {
    if (node.type === 'DIAGRAM') {
      if (node.gitStatus !== undefined) filtered.push(node)
    } else {
      const children = filterChangedTreeNodes(node.children)
      if (children.length > 0) {
        filtered.push({ ...node, children })
      }
    }
  }
  return filtered
}

function pickInitialDiagram(nodes: readonly TreeNode[]): string | null {
  const all = collectDiagramPaths(nodes)
  if (all.length === 0) return null
  const preferred = all.find(p => p === 'context.mmd' || p === 'overview.mmd')
  if (preferred !== undefined) return preferred
  const archFirst = all.find(p => !p.split('/').some(seg => seg.toLowerCase() === 'impl'))
  return archFirst ?? all[0]!
}

function kindMeta(kind: DiagramKind | undefined): { label: string; className: string } {
  switch (kind) {
    case 'OVERVIEW':
      return { label: 'CTX', className: css.kindOverview ?? '' }
    case 'DOMAIN':
      return { label: 'DOM', className: css.kindDomain ?? '' }
    case 'FLOW':
      return { label: 'FLOW', className: css.kindFlow ?? '' }
    case 'SEQUENCE':
      return { label: 'SEQ', className: css.kindSequence ?? '' }
    case 'STATE':
      return { label: 'STA', className: css.kindState ?? '' }
    case 'CLASS':
      return { label: 'CLS', className: css.kindClass ?? '' }
    case 'DATA':
      return { label: 'DATA', className: css.kindData ?? '' }
    default:
      return { label: 'MMD', className: '' }
  }
}

function annotationKindClass(kind: ArchAnnotationKind): string {
  switch (kind) {
    case 'proposal':
      return css.annKindProposal ?? ''
    case 'impl':
      return css.annKindImpl ?? ''
    case 'drift':
      return css.annKindDrift ?? ''
    case 'commonality':
      return css.annKindCommonality ?? ''
    case 'question':
      return css.annKindQuestion ?? ''
    case 'design':
    default:
      return css.annKindDesign ?? ''
  }
}

function formatAuthorBadge(
  author: string,
  labels: {
    readonly human: string
    readonly ai: string
  },
): {
  readonly label: string
  readonly isHuman: boolean
} {
  const lower = author.toLowerCase()
  if (lower === 'human' || lower === 'user') {
    return { label: labels.human, isHuman: true }
  }
  if (lower === 'ai') {
    return { label: labels.ai, isHuman: false }
  }
  if (lower.startsWith('ai:')) {
    const role = author.slice(3).trim()
    return { label: role.length > 0 ? `${labels.ai} · ${role}` : labels.ai, isHuman: false }
  }
  return { label: author, isHuman: false }
}

export function ArchWebView(props: ArchWebViewProps): ReactNode {
  const { sessionId, useSessions, useTabInfo, wire, t } = props
  const { tab } = useTabInfo()
  const cwd = useSessions(sessions => selectSessionDirectory(sessions, sessionId))

  const [tree, setTree] = useState<ArchTree | null>(null)
  const [treeLoading, setTreeLoading] = useState(false)
  const [treeError, setTreeError] = useState<string | null>(null)
  const [onlyChanged, setOnlyChanged] = useState(false)

  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [diagram, setDiagram] = useState<Diagram | null>(null)
  const [diagramLoading, setDiagramLoading] = useState(false)
  const [diagramError, setDiagramError] = useState<string | null>(null)

  const [svg, setSvg] = useState<string | null>(null)
  const [syntaxError, setSyntaxError] = useState<string | null>(null)

  const [viewMode, setViewMode] = useState<'visual' | 'source' | 'diff'>('visual')
  const [showDiffOverlay, setShowDiffOverlay] = useState(true)
  const [treeOpen, setTreeOpen] = useState(true)
  const [collapsedDirs, setCollapsedDirs] = useState<ReadonlySet<string>>(() => new Set())
  const [zoom, setZoom] = useState(1)
  const [liveConnected, setLiveConnected] = useState(false)
  const [copied, setCopied] = useState(false)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [themeRevision, setThemeRevision] = useState(0)
  const [navHistory, setNavHistory] = useState<{ readonly entries: readonly string[]; readonly index: number }>({
    entries: [],
    index: -1,
  })
  const [navNotice, setNavNotice] = useState<string | null>(null)
  const navNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Review & collaboration annotation states
  const [annotateMode, setAnnotateMode] = useState(false)
  const [selectedTargets, setSelectedTargets] = useState<readonly string[]>([])
  const [draftKind, setDraftKind] = useState<ArchAnnotationKind>('design')
  const [draftMessage, setDraftMessage] = useState('')
  const [savingAnnotation, setSavingAnnotation] = useState(false)
  const [reviewPanelOpen, setReviewPanelOpen] = useState(false)
  const [showResolved, setShowResolved] = useState(false)
  const [activeAnnotationId, setActiveAnnotationId] = useState<string | null>(null)

  // Anchored floating thread popover + inline replies
  const [popoverState, setPopoverState] = useState<{
    readonly annotationId: string
    readonly left: number
    readonly top: number
  } | null>(null)
  const [replyDraftById, setReplyDraftById] = useState<Readonly<Record<string, string>>>({})
  const [replyingId, setReplyingId] = useState<string | null>(null)
  const [expandedReplyBoxId, setExpandedReplyBoxId] = useState<string | null>(null)

  const stageRef = useRef<HTMLDivElement | null>(null)
  const svgWrapRef = useRef<HTMLDivElement | null>(null)
  const targetIndexRef = useRef<Map<string, Element>>(new Map())
  const draftInputRef = useRef<HTMLInputElement | null>(null)

  const panState = useRef<{
    active: boolean
    moved: boolean
    startX: number
    startY: number
    scrollLeft: number
    scrollTop: number
  }>({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    scrollLeft: 0,
    scrollTop: 0,
  })

  // Re-render Mermaid when the app switches light/dark theme.
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return
    const observer = new MutationObserver(() => { setThemeRevision(v => v + 1) })
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ['data-ds-dark-theme', 'data-theme', 'data-color-scheme', 'class'],
    })
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-color-scheme', 'class'],
    })
    return () => { observer.disconnect() }
  }, [])
  const [isPanning, setIsPanning] = useState(false)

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
    drift: t('review.kind.drift'),
  }), [t])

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

  const changedCount = tree?.changedCount ?? 0
  const displayedTreeNodes = useMemo(() => {
    if (tree === null) return []
    if (onlyChanged && changedCount > 0) return filterChangedTreeNodes(tree.nodes)
    return tree.nodes
  }, [tree, onlyChanged, changedCount])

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

  const expandAncestorsFor = useCallback((diagramPath: string): void => {
    const ancestors = ancestorDirs(diagramPath)
    if (ancestors.length === 0) return
    setCollapsedDirs((prev) => {
      let changed = false
      for (const dir of ancestors) {
        if (prev.has(dir)) {
          changed = true
          break
        }
      }
      if (!changed) return prev
      const next = new Set(prev)
      for (const dir of ancestors) next.delete(dir)
      return next
    })
  }, [])

  const navigateTo = useCallback((
    nextPath: string,
    options?: { readonly pushHistory?: boolean; readonly expandAncestors?: boolean },
  ): void => {
    const pushHistory = options?.pushHistory !== false
    if (options?.expandAncestors !== false) {
      expandAncestorsFor(nextPath)
    }
    setSelectedPath(nextPath)
    setZoom(1)
    setNavNotice(null)
    setActiveAnnotationId(null)
    setPopoverState(null)
    setSelectedTargets([])
    if (stageRef.current !== null) {
      stageRef.current.scrollLeft = 0
      stageRef.current.scrollTop = 0
    }
    if (pushHistory) {
      setNavHistory((prev) => {
        const current = prev.index >= 0 ? prev.entries[prev.index] : undefined
        if (current === nextPath) return prev
        const trimmed = prev.index >= 0 ? prev.entries.slice(0, prev.index + 1) : []
        const entries = [...trimmed, nextPath]
        return { entries, index: entries.length - 1 }
      })
    }
  }, [expandAncestorsFor])

  const canGoBack = navHistory.index > 0
  const canGoForward = navHistory.index >= 0 && navHistory.index < navHistory.entries.length - 1

  const handleNavBack = useCallback((): void => {
    if (!canGoBack) return
    const nextIndex = navHistory.index - 1
    const targetPath = navHistory.entries[nextIndex]
    if (targetPath === undefined) return
    setNavHistory(prev => ({ ...prev, index: nextIndex }))
    navigateTo(targetPath, { pushHistory: false, expandAncestors: true })
  }, [canGoBack, navHistory, navigateTo])

  const handleNavForward = useCallback((): void => {
    if (!canGoForward) return
    const nextIndex = navHistory.index + 1
    const targetPath = navHistory.entries[nextIndex]
    if (targetPath === undefined) return
    setNavHistory(prev => ({ ...prev, index: nextIndex }))
    navigateTo(targetPath, { pushHistory: false, expandAncestors: true })
  }, [canGoForward, navHistory, navigateTo])

  const seenImplDirsRef = useRef<Set<string>>(new Set())

  const reconcileSelection = useCallback((nextTree: ArchTree): void => {
    const implDirs = collectImplDirPaths(nextTree.nodes)
    const unseenImplDirs = implDirs.filter(dir => !seenImplDirsRef.current.has(dir))
    if (unseenImplDirs.length > 0) {
      for (const dir of unseenImplDirs) seenImplDirsRef.current.add(dir)
      setCollapsedDirs((prev) => {
        const next = new Set(prev)
        for (const dir of unseenImplDirs) next.add(dir)
        return next
      })
    }

    const allPaths = collectDiagramPaths(nextTree.nodes)
    setSelectedPath((prev) => {
      const resolved = prev !== null && allPaths.includes(prev) ? prev : pickInitialDiagram(nextTree.nodes)
      if (resolved !== null) {
        setNavHistory((hist) => {
          if (hist.entries.length === 0) {
            return { entries: [resolved], index: 0 }
          }
          return hist
        })
      }
      return resolved
    })
  }, [])

  // Reset state when switching workspace/session target.
  useEffect(() => {
    seenImplDirsRef.current.clear()
    setCollapsedDirs(new Set())
    setNavHistory({ entries: [], index: -1 })
    setNavNotice(null)
    setAnnotateMode(false)
    setSelectedTargets([])
    setActiveAnnotationId(null)
    setPopoverState(null)
    setOnlyChanged(false)
  }, [target])

  // Auto-disable `onlyChanged` filter if there are no longer any changed diagrams.
  useEffect(() => {
    if (onlyChanged && changedCount === 0) {
      setOnlyChanged(false)
    }
  }, [onlyChanged, changedCount])

  const fetchTree = useCallback(async (signal?: AbortSignal): Promise<void> => {
    setTreeLoading(true)
    setTreeError(null)
    try {
      const res = await wire.getTree(target, signal)
      if (signal?.aborted) return
      if (!res.ok || res.value === undefined) {
        setTreeError(res.error?.message ?? 'Failed to load architecture tree.')
        setTree(null)
        return
      }
      setTree(res.value)
      reconcileSelection(res.value)
    } catch (err) {
      if (signal?.aborted) return
      setTreeError(err instanceof Error ? err.message : String(err))
    } finally {
      if (!signal?.aborted) setTreeLoading(false)
    }
  }, [wire, target, reconcileSelection])

  useEffect(() => {
    const ac = new AbortController()
    void fetchTree(ac.signal)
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
    const unsubscribe = wire.subscribeChanges(target, {
      onTree: (nextTree) => {
        setTree(nextTree)
        setTreeError(null)
        reconcileSelection(nextTree)
        setReloadNonce(n => n + 1)
      },
      onError: (message) => {
        setTree(null)
        setTreeError(message)
        setSelectedPath(null)
        setDiagram(null)
        setDiagramError(null)
        setSvg(null)
        setSyntaxError(null)
      },
      onStatus: setLiveConnected,
    })
    return unsubscribe
  }, [wire, target, reconcileSelection])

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

  // Fetch selected diagram whenever selection or revision changes.
  useEffect(() => {
    if (selectedPath === null) {
      setDiagram(null)
      setDiagramError(null)
      setSvg(null)
      setSyntaxError(null)
      return
    }

    const ac = new AbortController()
    setDiagramLoading(true)
    setDiagramError(null)

    void wire.getDiagram(target, selectedPath, ac.signal)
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
  }, [wire, target, selectedPath, reloadNonce])

  // Render Mermaid SVG whenever diagram source updates.
  useEffect(() => {
    if (diagram === null) {
      setSvg(null)
      setSyntaxError(null)
      return
    }

    let cancelled = false
    void renderMermaidDiagram(diagram.mermaid).then((result) => {
      if (cancelled) return
      if (result.ok) {
        setSvg(result.svg)
        setSyntaxError(null)
      } else {
        setSvg(null)
        setSyntaxError(result.error)
      }
    })

    return () => { cancelled = true }
  }, [diagram, themeRevision])

  const handleToggleDir = useCallback((dirPath: string): void => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev)
      if (next.has(dirPath)) next.delete(dirPath)
      else next.add(dirPath)
      return next
    })
  }, [])

  const handleFitCanvas = useCallback((): void => {
    const stage = stageRef.current
    const wrap = svgWrapRef.current
    const svgEl = wrap?.querySelector('svg')
    if (!stage || !svgEl) {
      setZoom(1)
      return
    }
    const vb = svgEl.viewBox?.baseVal
    const naturalW = (vb && vb.width > 0) ? vb.width : svgEl.getBoundingClientRect().width / Math.max(zoom, 0.01)
    const naturalH = (vb && vb.height > 0) ? vb.height : svgEl.getBoundingClientRect().height / Math.max(zoom, 0.01)
    if (naturalW <= 0 || naturalH <= 0) {
      setZoom(1)
      return
    }
    const availW = Math.max(stage.clientWidth - 40, 120)
    const availH = Math.max(stage.clientHeight - 40, 120)
    const fit = Math.min(availW / naturalW, availH / naturalH, 1.5)
    setZoom(clampZoom(Math.max(fit, FIT_MIN_ZOOM)))
  }, [zoom])

  const handleStageWheel = useCallback((e: WheelEvent<HTMLDivElement>): void => {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    const delta = e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP
    setZoom(z => clampZoom(z + delta))
  }, [])

  // Post-render SVG enhancement: natural viewBox pixel sizing + node IDs + clickable links.
  useEffect(() => {
    const wrap = svgWrapRef.current
    if (wrap === null || svg === null) return
    const svgEl = wrap.querySelector('svg')
    if (svgEl === null) return

    const vb = svgEl.viewBox?.baseVal
    if (vb && vb.width > 0 && vb.height > 0) {
      svgEl.style.width = `${Math.ceil(vb.width)}px`
      svgEl.style.height = `${Math.ceil(vb.height)}px`
      svgEl.style.maxWidth = 'none'
    }

    targetIndexRef.current = stampInteractiveTargets(svgEl)

    if (tree === null) return
    const anchors = svgEl.querySelectorAll('a')
    for (const anchor of anchors) {
      const href = anchor.getAttribute('href') ?? anchor.getAttribute('xlink:href') ?? ''
      if (href.length === 0) continue
      const resolved = resolveDiagramLink(href, selectedPath, tree)
      if (resolved.kind === 'diagram') {
        anchor.removeAttribute('target')
        anchor.setAttribute('data-arch-clickable', 'true')
        if (!anchor.hasAttribute('title') && anchor.querySelector('title') === null) {
          const titleEl = document.createElementNS('http://www.w3.org/2000/svg', 'title')
          titleEl.textContent = `${t('viewer.nav.jumpTo')}.arch/${resolved.path}`
          anchor.appendChild(titleEl)
        }
      } else if (resolved.kind === 'external') {
        anchor.setAttribute('data-arch-clickable', 'external')
      }
    }

    const candidates = svgEl.querySelectorAll<Element>(
      'g.node, g.statediagram-state, text.messageText, text.noteText, g.edgeLabel',
    )
    for (const el of candidates) {
      if (el.closest('a') !== null || el.querySelector('a') !== null) continue
      const text = el.textContent ?? ''
      const targetPath = findImplicitDiagramTarget(text, selectedPath, tree)
      if (targetPath === null) continue
      el.setAttribute('data-arch-target', targetPath)
      if (el.querySelector('title') === null) {
        const titleEl = document.createElementNS('http://www.w3.org/2000/svg', 'title')
        titleEl.textContent = `${t('viewer.nav.jumpTo')}.arch/${targetPath}`
        el.appendChild(titleEl)
      }
    }
  }, [svg, selectedPath, tree, t])

  const svgMarkup = useMemo(
    () => (svg === null ? undefined : { __html: svg }),
    [svg],
  )

  // Render non-destructive SVG overlays: clickable `↗`, Git diff `+`/`~`, and collaboration pins.
  useEffect(() => {
    const wrap = svgWrapRef.current
    if (wrap === null || svg === null) return
    const svgEl = wrap.querySelector('svg')
    if (svgEl === null) return

    const raf = requestAnimationFrame(() => {
      if (targetIndexRef.current.size === 0 || svgEl.querySelector('[data-arch-node-id]') === null) {
        targetIndexRef.current = stampInteractiveTargets(svgEl)
      }
      renderSvgAnnotationOverlays(svgEl, targetIndexRef.current, {
        annotations,
        showResolved,
        activeAnnotationId,
        selectedTargets: annotateMode ? selectedTargets : [],
        annotateMode,
        kindLabels,
        diff: diagram?.diff,
        showDiff: showDiffOverlay,
        diffLabels,
      })
    })
    return () => { cancelAnimationFrame(raf) }
  }, [
    svg,
    tree,
    annotations,
    showResolved,
    activeAnnotationId,
    annotateMode,
    selectedTargets,
    kindLabels,
    diagram?.diff,
    showDiffOverlay,
    diffLabels,
    zoom,
  ])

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

  const handleSvgClick = useCallback((e: MouseEvent<HTMLDivElement>): void => {
    if (panState.current.moved) {
      panState.current.moved = false
      return
    }
    const rawTarget = e.target
    if (!(rawTarget instanceof Element)) return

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

    // 2. In Annotate Mode, clicking any diagram node selects/deselects it (multi-select supported!).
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
      return
    }

    // 3. Normal Browse Mode: click-to-navigate on Mermaid `click` links or implicit references.
    const anchor = rawTarget.closest('a')
    if (anchor !== null) {
      const href = anchor.getAttribute('href') ?? anchor.getAttribute('xlink:href') ?? ''
      if (href.length === 0) return
      e.preventDefault()
      e.stopPropagation()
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
      return
    }

    const implicit = rawTarget.closest('[data-arch-target]')
    if (implicit !== null) {
      const targetPath = implicit.getAttribute('data-arch-target')
      if (targetPath !== null && targetPath.length > 0) {
        e.preventDefault()
        e.stopPropagation()
        navigateTo(targetPath, { pushHistory: true, expandAncestors: true })
        return
      }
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
    selectedPath,
    tree,
    navigateTo,
    showNavNotice,
    t,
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
    readonly notifyOnRejected: boolean
    readonly onApplied?: (diagram: Diagram) => void
    readonly onSettled?: () => void
  }): Promise<void> => {
    if (selectedPath === null) return
    try {
      const res = await wire.mutateAnnotation(target, params.mutation)
      if (!res.ok || res.value === undefined) {
        if (params.notifyOnRejected) {
          showNavNotice(`${t('review.saveError')}${res.error?.message ?? 'Unknown error'}`)
        }
        return
      }
      setDiagram(res.value)
      params.onApplied?.(res.value)
      void fetchTree()
    } catch (err) {
      showNavNotice(`${t('review.saveError')}${err instanceof Error ? err.message : String(err)}`)
    } finally {
      params.onSettled?.()
    }
  }, [selectedPath, wire, target, fetchTree, showNavNotice, t])

  const handleSaveAnnotation = useCallback(async (): Promise<void> => {
    if (selectedPath === null || savingAnnotation) return
    const trimmed = draftMessage.trim()
    if (trimmed.length === 0) return
    const targets = selectedTargets.length > 0 ? [...selectedTargets] : ['diagram']
    const previousIds = new Set(annotations.map(a => a.id))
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
      notifyOnRejected: true,
      onApplied: (nextDiagram) => {
        const created = nextDiagram.annotations.find(a => !previousIds.has(a.id)) ?? nextDiagram.annotations.at(-1)
        setDraftMessage('')
        setSelectedTargets([])
        setReviewPanelOpen(true)
        if (created !== undefined) setActiveAnnotationId(created.id)
      },
      onSettled: () => setSavingAnnotation(false),
    })
  }, [selectedPath, savingAnnotation, draftMessage, selectedTargets, annotations, draftKind, executeAnnotationAction])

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
      notifyOnRejected: true,
      onApplied: () => {
        setReplyDraftById(prev => ({ ...prev, [annotationId]: '' }))
      },
      onSettled: () => setReplyingId(null),
    })
  }, [selectedPath, replyingId, replyDraftById, executeAnnotationAction])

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
      notifyOnRejected: false,
      onApplied: () => {
        if (nextStatus === 'resolved' && popoverState?.annotationId === ann.id && !showResolved) {
          setPopoverState(null)
        }
      },
    })
  }, [selectedPath, popoverState, showResolved, executeAnnotationAction])

  const handleDeleteAnnotation = useCallback(async (annId: string): Promise<void> => {
    if (selectedPath === null) return
    await executeAnnotationAction({
      mutation: {
        operation: 'delete',
        path: selectedPath,
        id: annId,
      },
      notifyOnRejected: false,
      onApplied: () => {
        if (activeAnnotationId === annId) setActiveAnnotationId(null)
        if (popoverState?.annotationId === annId) setPopoverState(null)
      },
    })
  }, [selectedPath, activeAnnotationId, popoverState, executeAnnotationAction])

  const handleClearResolved = useCallback(async (): Promise<void> => {
    if (selectedPath === null) return
    await executeAnnotationAction({
      mutation: {
        operation: 'clear-resolved',
        path: selectedPath,
      },
      notifyOnRejected: false,
    })
  }, [selectedPath, executeAnnotationAction])

  const handleMouseDown = useCallback((e: MouseEvent<HTMLDivElement>): void => {
    if (e.button !== 0 || stageRef.current === null) return
    panState.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: stageRef.current.scrollLeft,
      scrollTop: stageRef.current.scrollTop,
    }
    setIsPanning(true)
  }, [])

  const handleMouseMove = useCallback((e: MouseEvent<HTMLDivElement>): void => {
    if (!panState.current.active || stageRef.current === null) return
    const dx = e.clientX - panState.current.startX
    const dy = e.clientY - panState.current.startY
    if (!panState.current.moved && Math.hypot(dx, dy) > 5) {
      panState.current.moved = true
      if (popoverState !== null) setPopoverState(null)
    }
    stageRef.current.scrollLeft = panState.current.scrollLeft - dx
    stageRef.current.scrollTop = panState.current.scrollTop - dy
  }, [popoverState])

  const stopPan = useCallback((): void => {
    if (!panState.current.active) return
    panState.current.active = false
    setIsPanning(false)
  }, [])

  const handleCopySource = useCallback((): void => {
    if (diagram === null || typeof navigator === 'undefined' || !navigator.clipboard) return
    void navigator.clipboard.writeText(diagram.mermaid).then(() => {
      setCopied(true)
      setTimeout(() => { setCopied(false) }, 1500)
    })
  }, [diagram])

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
              onClick={() => { handleToggleDir(node.path) }}
              title={impl ? t('tree.implTooltip') : node.path}
            >
              <span className={css.treeChevron}>{collapsed ? '▸' : '▾'}</span>
              <span className={css.treeName}>{node.name}/</span>
              {dirChanged > 0 && (
                <span className={css.gitBadgeDir} title={`${dirChanged} ${t('tree.filterChanged')}`}>
                  ~{dirChanged}
                </span>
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
      return (
        <button
          key={node.path}
          type="button"
          className={`${css.treeRow} ${selected ? css.treeRowSelected : ''}`}
          style={{ paddingLeft: `${8 + depth * 14}px` }}
          onClick={() => {
            navigateTo(node.path, { pushHistory: true, expandAncestors: false })
          }}
          title={node.path}
        >
          <span className={css.treeChevron}>•</span>
          <span className={css.treeName}>{node.name}</span>
          {node.gitStatus === 'added' && (
            <span className={css.gitBadgeAdded} title={t('diff.fileAdded')}>A</span>
          )}
          {node.gitStatus === 'modified' && (
            <span className={css.gitBadgeModified} title={t('diff.fileModified')}>M</span>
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
            className={`${css.btn} ${treeOpen ? css.btnActive : ''}`}
            onClick={() => { setTreeOpen(open => !open) }}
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

      <div className={css.body}>
        {treeOpen && (
          <aside className={css.treePane} aria-label={t('tree.title')}>
            <div className={css.treeHeaderRow}>
              <span className={css.treeHeaderTitle}>{t('tree.title')}</span>
              {changedCount > 0 && (
                <div className={css.treeFilterGroup}>
                  <button
                    type="button"
                    className={`${css.treeFilterBtn} ${!onlyChanged ? css.treeFilterBtnActive : ''}`}
                    onClick={() => { setOnlyChanged(false) }}
                  >
                    {t('tree.filterAll')}
                  </button>
                  <button
                    type="button"
                    className={`${css.treeFilterBtn} ${onlyChanged ? css.treeFilterBtnActive : ''}`}
                    onClick={() => { setOnlyChanged(true) }}
                  >
                    {t('tree.filterChanged')} ({changedCount})
                  </button>
                </div>
              )}
            </div>
            <div className={css.treeList}>
              {tree !== null && displayedTreeNodes.length > 0 && renderTreeNodes(displayedTreeNodes, 0)}
              {tree !== null && onlyChanged && displayedTreeNodes.length === 0 && (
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
        )}

        <main className={css.viewerPane}>
          {treeError !== null ? (
            <div className={css.errorBanner}>
              <div className={css.errorTitle}>{t('viewer.error.readTitle')}</div>
              <div className={css.errorDetail}>{treeError}</div>
            </div>
          ) : isEmpty ? (
            <div className={css.emptyState} data-arch-state="empty">
              <ArchDiagramIcon size={32} />
              <p className={css.emptyTitle}>{t('tree.empty.title')}</p>
              <p className={css.emptyBody}>{t('tree.empty.body')}</p>
            </div>
          ) : selectedPath === null ? (
            <div className={css.emptyState}>
              <p className={css.emptyBody}>{treeLoading ? t('viewer.loading') : t('viewer.selectHint')}</p>
            </div>
          ) : diagramError !== null ? (
            <div className={css.errorBanner} data-arch-state="read-error">
              <div className={css.errorTitle}>{t('viewer.error.readTitle')}</div>
              <div className={css.errorDetail}>{diagramError}</div>
            </div>
          ) : diagram === null && diagramLoading ? (
            <div className={css.emptyState}>
              <p className={css.emptyBody}>{t('viewer.loading')}</p>
            </div>
          ) : diagram !== null && viewMode === 'diff' ? (
            <div className={css.diffWrap}>
              {diagram.diff === undefined || diagram.diff.fileStatus === 'unchanged' ? (
                <div className={css.emptyState}>
                  <p className={css.emptyBody}>{t('diff.empty')}</p>
                </div>
              ) : (
                <>
                  <div className={css.diffHeaderBar}>
                    <span className={diagram.diff.fileStatus === 'added' ? css.gitBadgeAdded : css.gitBadgeModified}>
                      {diagram.diff.fileStatus === 'added' ? t('diff.fileAdded') : t('diff.fileModified')}
                    </span>
                    <span className={css.diffRefLabel}>{diagram.diff.baseRef} → Working Tree</span>
                    <span className={css.diffStatAdd}>+{diagram.diff.addedLines}</span>
                    <span className={css.diffStatDel}>−{diagram.diff.removedLines}</span>
                    {diagram.diff.nodes.length > 0 && (
                      <span className={css.diffNodeCount}>
                        {diagram.diff.nodes.filter(n => n.status === 'added').length} + · {diagram.diff.nodes.filter(n => n.status === 'modified').length} ~
                      </span>
                    )}
                  </div>
                  <div className={css.diffLinesBox}>
                    {diagram.diff.lines.map((line, i) => (
                      <div
                        key={i}
                        className={`${css.diffLine} ${line.type === 'add' ? css.diffLineAdd : line.type === 'del' ? css.diffLineDel : ''}`}
                      >
                        <span className={css.diffLineNum}>{line.oldLine ?? ''}</span>
                        <span className={css.diffLineNum}>{line.newLine ?? ''}</span>
                        <span className={css.diffLineSign}>
                          {line.type === 'add' ? '+' : line.type === 'del' ? '−' : ' '}
                        </span>
                        <span className={css.diffLineText}>{line.text}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          ) : diagram !== null && (viewMode === 'source' || syntaxError !== null) ? (
            <>
              {syntaxError !== null && (
                <div className={css.errorBanner} data-arch-state="syntax-fallback">
                  <div className={css.errorTitle}>{t('viewer.error.syntaxTitle')}</div>
                  <div className={css.errorDetail}>{syntaxError}</div>
                </div>
              )}
              <div className={css.sourceWrap}>
                <pre className={css.sourceCode}>{diagram.mermaid}</pre>
              </div>
            </>
          ) : (
            <>
              {navNotice !== null && (
                <div className={css.navNotice} role="status">{navNotice}</div>
              )}

              {annotateMode && (
                <div className={css.composerBar} data-arch-annotate-composer>
                  <div className={css.composerRow}>
                    <div className={css.composerTargets}>
                      {selectedTargets.length === 0 ? (
                        <span className={css.targetChipDiagram}>@{t('review.wholeDiagram')}</span>
                      ) : (
                        selectedTargets.map(tok => (
                          <button
                            key={tok}
                            type="button"
                            className={css.targetChip}
                            onClick={() => { handleToggleTargetSelection(tok) }}
                            title={tok}
                          >
                            @{tok} ×
                          </button>
                        ))
                      )}
                      {selectedTargets.length > 0 && (
                        <button
                          type="button"
                          className={css.linkBtn}
                          onClick={() => { setSelectedTargets([]) }}
                        >
                          {t('review.wholeDiagram')}
                        </button>
                      )}
                      <span className={css.composerHint}>{t('review.composerHint')}</span>
                    </div>
                    <div className={css.kindPills}>
                      {ANNOTATION_KINDS.map(kind => (
                        <button
                          key={kind}
                          type="button"
                          className={`${css.kindPill} ${annotationKindClass(kind)} ${draftKind === kind ? css.kindPillActive : ''}`}
                          onClick={() => { setDraftKind(kind) }}
                        >
                          {kindLabels[kind]}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className={css.composerRow}>
                    <input
                      ref={draftInputRef}
                      type="text"
                      className={css.composerInput}
                      value={draftMessage}
                      onChange={e => { setDraftMessage(e.target.value) }}
                      onKeyDown={handleDraftKeyDown}
                      placeholder={t('review.placeholder')}
                      disabled={savingAnnotation}
                    />
                    <button
                      type="button"
                      className={`${css.btn} ${css.btnPrimary}`}
                      onClick={() => { void handleSaveAnnotation() }}
                      disabled={savingAnnotation || draftMessage.trim().length === 0}
                    >
                      {t('review.save')}
                    </button>
                    <button
                      type="button"
                      className={css.btn}
                      onClick={() => {
                        setAnnotateMode(false)
                        setSelectedTargets([])
                      }}
                    >
                      {t('review.cancel')}
                    </button>
                  </div>
                </div>
              )}

              {showDiffOverlay && diagram?.diff && diagram.diff.removedNodes.length > 0 && !annotateMode && (
                <div className={css.removedNodesStrip}>
                  <span className={css.removedNodesTag}>{t('diff.removedNodes')}</span>
                  {diagram.diff.removedNodes.map(rn => (
                    <span key={rn.id} className={css.removedNodeChip} title={rn.label}>
                      −{rn.id}{rn.label !== rn.id ? ` (${rn.label.slice(0, 28)})` : ''}
                    </span>
                  ))}
                </div>
              )}

              {openDiagramNotes.length > 0 && !annotateMode && (
                <div className={css.diagramNoteStrip}>
                  {openDiagramNotes.map((ann) => {
                    const authorBadge = formatAuthorBadge(ann.author, authorLabels)
                    return (
                      <button
                        key={ann.id}
                        type="button"
                        className={`${css.diagramNoteChip} ${annotationKindClass(ann.kind)}`}
                        onClick={() => { focusAnnotation(ann, true) }}
                      >
                        <span className={css.diagramNoteTag}>{t('review.diagramBanner')} · {kindLabels[ann.kind]}</span>
                        <span className={css.diagramNoteAuthor}>{authorBadge.label}</span>
                        <span className={css.diagramNoteMsg}>{ann.message}</span>
                        {ann.replies.length > 0 && (
                          <span className={css.replyCountPill}>{ann.replies.length} {t('review.repliesCount')}</span>
                        )}
                      </button>
                    )
                  })}
                </div>
              )}

              <div className={css.stageShell}>
                <div
                  ref={stageRef}
                  className={`${css.stage} ${isPanning ? css.stagePanning : ''} ${annotateMode ? css.stageAnnotate : ''}`}
                  onWheel={handleStageWheel}
                  onMouseDown={handleMouseDown}
                  onMouseMove={handleMouseMove}
                  onMouseUp={stopPan}
                  onMouseLeave={stopPan}
                  data-arch-state="rendered"
                >
                  {svgMarkup !== undefined && (
                    <div className={css.stageInner}>
                      <div
                        ref={svgWrapRef}
                        className={`${css.svgWrap} ${annotateMode ? css.svgWrapAnnotate : ''}`}
                        style={{ transform: `scale(${zoom})` }}
                        onClick={handleSvgClick}
                        dangerouslySetInnerHTML={svgMarkup}
                      />
                    </div>
                  )}
                </div>

                {popoverState !== null && popoverAnnotation !== null && (
                  <div
                    className={css.threadPopover}
                    style={{ left: `${popoverState.left}px`, top: `${popoverState.top}px` }}
                    onClick={e => { e.stopPropagation() }}
                    data-arch-thread-popover
                  >
                    <div className={css.popoverHeader}>
                      <div className={css.reviewItemMeta}>
                        <span className={`${css.reviewKindPill} ${annotationKindClass(popoverAnnotation.kind)}`}>
                          {kindLabels[popoverAnnotation.kind]}
                        </span>
                        {(() => {
                          const badge = formatAuthorBadge(popoverAnnotation.author, authorLabels)
                          return (
                            <span className={`${css.reviewAuthorPill} ${badge.isHuman ? css.authorHuman : css.authorAi}`}>
                              {badge.label}
                            </span>
                          )
                        })()}
                        {popoverAnnotation.targets.map(tok => (
                          <span key={tok} className={css.reviewTargetPill}>
                            @{tok.toLowerCase() === 'diagram' ? t('review.wholeDiagram') : tok}
                          </span>
                        ))}
                      </div>
                      <button
                        type="button"
                        className={css.popoverCloseBtn}
                        onClick={() => { setPopoverState(null) }}
                        title="Close"
                      >
                        ×
                      </button>
                    </div>

                    <div className={css.popoverBody}>
                      <div className={css.reviewMessage}>{popoverAnnotation.message}</div>

                      {popoverAnnotation.replies.length > 0 && (
                        <div className={css.replyList}>
                          {popoverAnnotation.replies.map((rep, rIdx) => {
                            const repAuthor = formatAuthorBadge(rep.author, authorLabels)
                            return (
                              <div key={`${rep.line}-${rIdx}`} className={css.replyItem}>
                                <span className={`${css.reviewAuthorPill} ${repAuthor.isHuman ? css.authorHuman : css.authorAi}`}>
                                  {repAuthor.label}
                                </span>
                                <span className={css.replyText}>{rep.message}</span>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>

                    <div className={css.popoverFooter}>
                      <div className={css.replyInputRow}>
                        <input
                          type="text"
                          className={css.replyInput}
                          value={replyDraftById[popoverAnnotation.id] ?? ''}
                          onChange={(e) => {
                            const val = e.target.value
                            setReplyDraftById(prev => ({ ...prev, [popoverAnnotation.id]: val }))
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault()
                              void handleSendReply(popoverAnnotation.id)
                            } else if (e.key === 'Escape') {
                              setPopoverState(null)
                            }
                          }}
                          placeholder={t('review.replyPlaceholder')}
                          disabled={replyingId === popoverAnnotation.id}
                        />
                        <button
                          type="button"
                          className={`${css.miniBtn} ${css.btnPrimary}`}
                          onClick={() => { void handleSendReply(popoverAnnotation.id) }}
                          disabled={replyingId === popoverAnnotation.id || (replyDraftById[popoverAnnotation.id] ?? '').trim().length === 0}
                        >
                          {t('review.reply')}
                        </button>
                      </div>
                      <div className={css.popoverActionRow}>
                        <button
                          type="button"
                          className={css.miniBtn}
                          onClick={() => { void handleToggleAnnotationStatus(popoverAnnotation) }}
                        >
                          {popoverAnnotation.status === 'resolved' ? t('review.reopen') : t('review.resolve')}
                        </button>
                        <button
                          type="button"
                          className={`${css.miniBtn} ${css.miniBtnDanger}`}
                          onClick={() => { void handleDeleteAnnotation(popoverAnnotation.id) }}
                        >
                          {t('review.delete')}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {reviewPanelOpen && (
                <section className={css.reviewPanel} aria-label={t('review.panelTitle')}>
                  <div className={css.reviewPanelHeader}>
                    <div className={css.reviewPanelTitleGroup}>
                      <span className={css.reviewPanelTitle}>{t('review.panelTitle')}</span>
                      <span className={css.reviewSummary}>
                        {openAnnotations.length} {t('review.openCount')}
                        {resolvedAnnotations.length > 0 ? ` · ${resolvedAnnotations.length} ${t('review.resolvedCount')}` : ''}
                      </span>
                    </div>
                    <div className={css.reviewPanelActions}>
                      <div className={css.segmented}>
                        <button
                          type="button"
                          className={`${css.segBtn} ${!showResolved ? css.segBtnActive : ''}`}
                          onClick={() => { setShowResolved(false) }}
                        >
                          {t('review.filterOpen')}
                        </button>
                        <button
                          type="button"
                          className={`${css.segBtn} ${showResolved ? css.segBtnActive : ''}`}
                          onClick={() => { setShowResolved(true) }}
                        >
                          {t('review.filterAll')}
                        </button>
                      </div>
                      {resolvedAnnotations.length > 0 && (
                        <button
                          type="button"
                          className={css.btn}
                          onClick={() => { void handleClearResolved() }}
                        >
                          {t('review.clearResolved')}
                        </button>
                      )}
                      <button
                        type="button"
                        className={css.btn}
                        onClick={() => { setReviewPanelOpen(false) }}
                        title="Close"
                      >
                        ▾
                      </button>
                    </div>
                  </div>

                  <div className={css.reviewList}>
                    {visibleAnnotations.length === 0 ? (
                      <div className={css.reviewEmpty}>{t('review.empty')}</div>
                    ) : (
                      visibleAnnotations.map((ann, idx) => {
                        const isActive = activeAnnotationId === ann.id
                        const isResolved = ann.status === 'resolved'
                        const authorBadge = formatAuthorBadge(ann.author, authorLabels)
                        const showReplyBox = expandedReplyBoxId === ann.id
                        return (
                          <div
                            key={ann.id}
                            className={`${css.reviewItem} ${isActive ? css.reviewItemActive : ''} ${isResolved ? css.reviewItemResolved : ''}`}
                            onClick={() => { focusAnnotation(ann, true) }}
                          >
                            <span className={`${css.reviewIndex} ${annotationKindClass(ann.kind)}`}>
                              {idx + 1}
                            </span>
                            <div className={css.reviewItemBody}>
                              <div className={css.reviewItemMeta}>
                                <span className={`${css.reviewKindPill} ${annotationKindClass(ann.kind)}`}>
                                  {kindLabels[ann.kind]}
                                </span>
                                <span className={`${css.reviewAuthorPill} ${authorBadge.isHuman ? css.authorHuman : css.authorAi}`}>
                                  {authorBadge.label}
                                </span>
                                {ann.targets.map(tok => (
                                  <span key={tok} className={css.reviewTargetPill}>
                                    @{tok.toLowerCase() === 'diagram' ? t('review.wholeDiagram') : tok}
                                  </span>
                                ))}
                                {ann.replies.length > 0 && (
                                  <span className={css.replyCountPill}>
                                    {ann.replies.length} {t('review.repliesCount')}
                                  </span>
                                )}
                              </div>
                              <div className={css.reviewMessage}>{ann.message}</div>

                              {ann.replies.length > 0 && (
                                <div className={css.replyList}>
                                  {ann.replies.map((rep, rIdx) => {
                                    const repAuthor = formatAuthorBadge(rep.author, authorLabels)
                                    return (
                                      <div key={`${rep.line}-${rIdx}`} className={css.replyItem}>
                                        <span className={`${css.reviewAuthorPill} ${repAuthor.isHuman ? css.authorHuman : css.authorAi}`}>
                                          {repAuthor.label}
                                        </span>
                                        <span className={css.replyText}>{rep.message}</span>
                                      </div>
                                    )
                                  })}
                                </div>
                              )}

                              {showReplyBox && (
                                <div
                                  className={css.replyInputRow}
                                  onClick={e => { e.stopPropagation() }}
                                >
                                  <input
                                    type="text"
                                    className={css.replyInput}
                                    value={replyDraftById[ann.id] ?? ''}
                                    onChange={(e) => {
                                      const val = e.target.value
                                      setReplyDraftById(prev => ({ ...prev, [ann.id]: val }))
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter' && !e.shiftKey) {
                                        e.preventDefault()
                                        void handleSendReply(ann.id)
                                      } else if (e.key === 'Escape') {
                                        setExpandedReplyBoxId(null)
                                      }
                                    }}
                                    placeholder={t('review.replyPlaceholder')}
                                    disabled={replyingId === ann.id}
                                    autoFocus
                                  />
                                  <button
                                    type="button"
                                    className={`${css.miniBtn} ${css.btnPrimary}`}
                                    onClick={() => { void handleSendReply(ann.id) }}
                                    disabled={replyingId === ann.id || (replyDraftById[ann.id] ?? '').trim().length === 0}
                                  >
                                    {t('review.reply')}
                                  </button>
                                </div>
                              )}
                            </div>
                            <div
                              className={css.reviewItemActions}
                              onClick={e => { e.stopPropagation() }}
                            >
                              <button
                                type="button"
                                className={css.miniBtn}
                                onClick={() => {
                                  setExpandedReplyBoxId(prev => (prev === ann.id ? null : ann.id))
                                }}
                              >
                                {t('review.reply')}
                              </button>
                              <button
                                type="button"
                                className={css.miniBtn}
                                onClick={() => { void handleToggleAnnotationStatus(ann) }}
                              >
                                {isResolved ? t('review.reopen') : t('review.resolve')}
                              </button>
                              <button
                                type="button"
                                className={`${css.miniBtn} ${css.miniBtnDanger}`}
                                onClick={() => { void handleDeleteAnnotation(ann.id) }}
                              >
                                {t('review.delete')}
                              </button>
                            </div>
                          </div>
                        )
                      })
                    )}
                  </div>
                </section>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  )
}

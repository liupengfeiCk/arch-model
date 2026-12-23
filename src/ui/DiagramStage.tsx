/**
 * DiagramStage: owns visual/source/diff mode, zoom/pan/fit state and renders
 * the selected diagram's stage. DiagramRenderer supplies the SVG; AnnotationLayer
 * decorates it non-destructively; ReviewSurface supplies composer/popover/panel
 * slots so its anchored popover stays inside `.stageShell`.
 * @module dsh-harness-arch-model-bundle/ui/DiagramStage
 */

import {
  useCallback,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  type WheelEvent,
} from 'react'
import { ArchDiagramIcon } from './ArchIcon.tsx'
import { proposalChangedDiagrams } from './board-state.ts'
import { clampZoom, FIT_MIN_ZOOM, ZOOM_STEP } from './view-helpers.ts'
import { DiagramRenderer, type DiagramRendererState } from './DiagramRenderer.tsx'
import { AnnotationLayer, type AnnotationLayerProps } from './AnnotationLayer.tsx'
import type { ArchProposalSummary, Diagram } from './types.ts'
import type { ArchModelLocaleKey } from './locales.ts'
import css from './ArchWebView.module.css'

type ArchTranslate = (key: ArchModelLocaleKey) => string

export interface StagePanState {
  active: boolean
  moved: boolean
  startX: number
  startY: number
  scrollLeft: number
  scrollTop: number
}

export interface DiagramStageState {
  readonly viewMode: 'visual' | 'source' | 'diff'
  readonly setViewMode: (mode: 'visual' | 'source' | 'diff') => void
  readonly showDiffOverlay: boolean
  readonly setShowDiffOverlay: (visible: boolean | ((prev: boolean) => boolean)) => void
  readonly zoom: number
  readonly setZoom: (updater: number | ((prev: number) => number)) => void
  readonly isPanning: boolean
  readonly stageRef: RefObject<HTMLDivElement | null>
  readonly svgWrapRef: RefObject<HTMLDivElement | null>
  readonly targetIndexRef: { current: Map<string, Element> }
  readonly panStateRef: RefObject<StagePanState>
  readonly handleFitCanvas: () => void
  readonly handleStageWheel: (event: WheelEvent<HTMLDivElement>) => void
  readonly handleMouseDown: (event: MouseEvent<HTMLDivElement>) => void
  readonly handleMouseMove: (event: MouseEvent<HTMLDivElement>) => void
  readonly stopPan: () => void
}

export function useDiagramStageState(closePopover: () => void): DiagramStageState {
  const [viewMode, setViewMode] = useState<'visual' | 'source' | 'diff'>('visual')
  const [showDiffOverlay, setShowDiffOverlay] = useState(true)
  const [zoom, setZoom] = useState(1)
  const [isPanning, setIsPanning] = useState(false)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const svgWrapRef = useRef<HTMLDivElement | null>(null)
  const targetIndexRef = useRef<Map<string, Element>>(new Map())
  const panStateRef = useRef<StagePanState>({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    scrollLeft: 0,
    scrollTop: 0,
  })
  const closePopoverRef = useRef(closePopover)
  closePopoverRef.current = closePopover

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
    const availW = Math.max(stage.clientWidth - 32, 120)
    const availH = Math.max(stage.clientHeight - 32, 120)
    const fit = Math.min(availW / naturalW, availH / naturalH, 1.5)
    setZoom(clampZoom(Math.max(fit, FIT_MIN_ZOOM)))
  }, [zoom])

  const handleStageWheel = useCallback((e: WheelEvent<HTMLDivElement>): void => {
    if (!e.ctrlKey && !e.metaKey) return
    e.preventDefault()
    const delta = e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP
    setZoom(z => clampZoom(z + delta))
  }, [])

  const handleMouseDown = useCallback((e: MouseEvent<HTMLDivElement>): void => {
    if (e.button !== 0 || stageRef.current === null) return
    panStateRef.current = {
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
    if (!panStateRef.current.active || stageRef.current === null) return
    const dx = e.clientX - panStateRef.current.startX
    const dy = e.clientY - panStateRef.current.startY
    if (!panStateRef.current.moved && Math.hypot(dx, dy) > 5) {
      panStateRef.current.moved = true
      closePopoverRef.current()
    }
    stageRef.current.scrollLeft = panStateRef.current.scrollLeft - dx
    stageRef.current.scrollTop = panStateRef.current.scrollTop - dy
  }, [])

  const stopPan = useCallback((): void => {
    if (!panStateRef.current.active) return
    panStateRef.current.active = false
    setIsPanning(false)
  }, [])

  return {
    viewMode,
    setViewMode,
    showDiffOverlay,
    setShowDiffOverlay,
    zoom,
    setZoom,
    isPanning,
    stageRef,
    svgWrapRef,
    targetIndexRef,
    panStateRef,
    handleFitCanvas,
    handleStageWheel,
    handleMouseDown,
    handleMouseMove,
    stopPan,
  }
}

export interface DiagramStageProps {
  readonly t: ArchTranslate
  readonly isEmpty: boolean
  readonly treeError: string | null
  readonly selectedPath: string | null
  readonly treeLoading: boolean
  readonly diagramError: string | null
  readonly diagramLoading: boolean
  readonly diagram: Diagram | null
  readonly navNotice: string | null
  readonly activeProposal: ArchProposalSummary | null
  readonly annotateMode: boolean
  readonly state: DiagramStageState
  readonly renderer: DiagramRendererState
  readonly annotation: AnnotationLayerProps
  readonly reviewComposer: ReactNode
  readonly reviewPopover: ReactNode
  readonly reviewPanel: ReactNode
  readonly handleSvgClick: (event: MouseEvent<HTMLDivElement>) => void
  readonly navigateTo: (path: string, options?: { pushHistory?: boolean; expandAncestors?: boolean }) => void
}

export function DiagramStage(props: DiagramStageProps): ReactNode {
  const {
    t,
    isEmpty,
    treeError,
    selectedPath,
    treeLoading,
    diagramError,
    diagramLoading,
    diagram,
    navNotice,
    activeProposal,
    annotateMode,
    state,
    renderer,
    annotation,
    reviewComposer,
    reviewPopover,
    reviewPanel,
    handleSvgClick,
    navigateTo,
  } = props
  const {
    viewMode,
    zoom,
    isPanning,
    stageRef,
    svgWrapRef,
    handleStageWheel,
    handleMouseDown,
    handleMouseMove,
    stopPan,
  } = state
  const { syntaxError, svgMarkup } = renderer

  return (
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

          {annotateMode && reviewComposer}

          <AnnotationLayer {...annotation} />

          {diagram?.proposalStatus === 'deleted' && (
            <div className={css.deletedBanner} role="status">
              ✦ {t('evolve.deletedBanner')}
            </div>
          )}

          {activeProposal !== null && diagram?.proposalStatus === 'unchanged' && (() => {
            const changedList = proposalChangedDiagrams(activeProposal)
            return (
              <div className={css.unchangedBanner} role="status">
                <span>{t('evolve.unchangedBanner')}</span>
                {changedList.length > 0 && (
                  <button
                    type="button"
                    className={css.linkBtn}
                    onClick={() => {
                      navigateTo(changedList[0]!, { pushHistory: true, expandAncestors: true })
                    }}
                  >
                    {t('evolve.jumpToChanged')} ({changedList.length}) →
                  </button>
                )}
              </div>
            )
          })()}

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
              <DiagramRenderer
                svgMarkup={svgMarkup}
                annotateMode={annotateMode}
                zoom={zoom}
                wrapRef={svgWrapRef}
                onClick={handleSvgClick}
              />
            </div>

            {reviewPopover}
          </div>

          {reviewPanel}
        </>
      )}
    </main>
  )
}

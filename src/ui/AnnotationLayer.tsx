/**
 * AnnotationLayer: non-destructive SVG overlays, native-click marker stamping,
 * diff markers, target highlights and whole-diagram discussion chips. It only
 * decorates the rendered SVG DOM; it never mutates diagram source.
 * @module dsh-harness-arch-model-bundle/ui/AnnotationLayer
 */

import { useEffect, type ReactNode, type RefObject } from 'react'
import {
  renderSvgAnnotationOverlays,
  scrollStageToAnnotation,
  stampInteractiveTargets,
} from './svg-annotations.ts'
import { resolveDiagramLink } from './nav-links.ts'
import { annotationKindClass, formatAuthorBadge } from './view-helpers.ts'
import type {
  ArchAnnotation,
  ArchAnnotationKind,
  ArchTree,
  DiagramDiff,
} from './types.ts'
import type { ArchModelLocaleKey } from './locales.ts'
import css from './ArchWebView.module.css'

type ArchTranslate = (key: ArchModelLocaleKey) => string

export interface AnnotationLayerProps {
  readonly svg: string | null
  readonly tree: ArchTree | null
  readonly selectedPath: string | null
  readonly annotations: readonly ArchAnnotation[]
  readonly openDiagramNotes: readonly ArchAnnotation[]
  readonly showResolved: boolean
  readonly activeAnnotationId: string | null
  readonly selectedTargets: readonly string[]
  readonly annotateMode: boolean
  readonly pendingFocusTargets: readonly string[] | null
  readonly kindLabels: Record<ArchAnnotationKind, string>
  readonly authorLabels: { readonly human: string; readonly ai: string }
  readonly diff: DiagramDiff | undefined
  readonly showDiffOverlay: boolean
  readonly diffLabels: { readonly added: string; readonly modified: string }
  readonly zoom: number
  readonly stageRef: RefObject<HTMLDivElement | null>
  readonly svgWrapRef: RefObject<HTMLDivElement | null>
  readonly targetIndexRef: { current: Map<string, Element> }
  readonly focusAnnotation: (ann: ArchAnnotation, openPopover?: boolean) => void
  readonly t: ArchTranslate
}

export function AnnotationLayer(props: AnnotationLayerProps): ReactNode {
  const {
    svg,
    tree,
    selectedPath,
    annotations,
    showResolved,
    activeAnnotationId,
    selectedTargets,
    annotateMode,
    pendingFocusTargets,
    kindLabels,
    diff,
    showDiffOverlay,
    diffLabels,
    zoom,
    stageRef,
    svgWrapRef,
    targetIndexRef,
    t,
  } = props

  // Post-render SVG enhancement: natural viewBox sizing, node IDs and native
  // click marker stamping. e4 keeps native click as the only navigation path.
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
  }, [svg, selectedPath, tree, t, svgWrapRef, targetIndexRef])

  // Non-destructive SVG overlays: extra clickable marks, Git diff marks and
  // collaboration pins/highlights.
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
        selectedTargets: annotateMode ? selectedTargets : (pendingFocusTargets ?? []),
        annotateMode,
        kindLabels,
        diff,
        showDiff: showDiffOverlay,
        diffLabels,
      })
      if (pendingFocusTargets !== null && pendingFocusTargets.length > 0 && stageRef.current !== null) {
        scrollStageToAnnotation(stageRef.current, svgEl, targetIndexRef.current, {
          id: '__edge__',
          author: 'ai',
          kind: 'question',
          status: 'open',
          targets: pendingFocusTargets,
          message: '',
          replies: [],
          line: 0,
        })
      }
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
    pendingFocusTargets,
    kindLabels,
    diff,
    showDiffOverlay,
    diffLabels,
    zoom,
    stageRef,
    svgWrapRef,
    targetIndexRef,
  ])

  const { openDiagramNotes, authorLabels, focusAnnotation } = props
  return (
    <>
      {showDiffOverlay && diff && diff.removedNodes.length > 0 && !annotateMode && (
        <div className={css.evaporatedInlineRow}>
          <span className={css.evaporatedInlineTag}>{t('diff.removedNodes')}</span>
          {diff.removedNodes.map(rn => (
            <span key={rn.id} className={css.evaporatedInlineChip} title={rn.label}>
              −{rn.id}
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
    </>
  )
}

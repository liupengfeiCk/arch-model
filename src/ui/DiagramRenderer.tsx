/**
 * DiagramRenderer: owns offline Mermaid rendering, serial render cancellation,
 * theme-following re-render and the SVG canvas node wrapper. Rendering failures
 * are returned to DiagramStage so it can fall back to raw source.
 * @module dsh-harness-arch-model-bundle/ui/DiagramRenderer
 */

import { useEffect, useMemo, useState, type MouseEventHandler, type ReactNode, type RefObject } from 'react'
import { renderMermaidDiagram } from './mermaid-render.ts'
import type { Diagram } from './types.ts'
import css from './ArchWebView.module.css'

export interface DiagramRendererState {
  readonly svg: string | null
  readonly syntaxError: string | null
  readonly svgMarkup: { readonly __html: string } | undefined
}

/** Render lifecycle half used by the stage orchestrator. */
export function useDiagramRenderer(diagram: Diagram | null): DiagramRendererState {
  const [svg, setSvg] = useState<string | null>(null)
  const [syntaxError, setSyntaxError] = useState<string | null>(null)
  const [themeRevision, setThemeRevision] = useState(0)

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

  const svgMarkup = useMemo(
    () => (svg === null ? undefined : { __html: svg }),
    [svg],
  )
  return { svg, syntaxError, svgMarkup }
}

export interface DiagramRendererProps {
  readonly svgMarkup: { readonly __html: string } | undefined
  readonly annotateMode: boolean
  readonly zoom: number
  readonly wrapRef: RefObject<HTMLDivElement | null>
  readonly onClick: MouseEventHandler<HTMLDivElement>
}

/** Visual SVG canvas boundary rendered inside DiagramStage. */
export function DiagramRenderer(props: DiagramRendererProps): ReactNode {
  if (props.svgMarkup === undefined) return null
  return (
    <div className={css.stageInner}>
      <div
        ref={props.wrapRef}
        className={`${css.svgWrap} ${props.annotateMode ? css.svgWrapAnnotate : ''}`}
        style={{ transform: `scale(${props.zoom})` }}
        onClick={props.onClick}
        dangerouslySetInnerHTML={props.svgMarkup}
      />
    </div>
  )
}

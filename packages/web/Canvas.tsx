import React, { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Maximize2, Minus, Plus, Scan, X, TriangleAlert } from 'lucide-react'
import type { Diagram, Review } from '../contracts/view.ts'
import { stampInteractiveTargets, renderSvgAnnotationOverlays } from '../../src/ui/svg-annotations.ts'
import { kindLabels } from './ui.tsx'

interface Mermaid {
  initialize(config: object): void
  render(id: string, source: string): Promise<{ svg: string }>
}
const mermaid = (window as unknown as { mermaid: Mermaid }).mermaid
let queue = Promise.resolve(),
  counter = 0
type Size = { width: number; height: number }
export type Viewport = { scale: number; pan: { x: number; y: number } }
export const initialViewport: Viewport = { scale: 1, pan: { x: 0, y: 0 } }
type Props = {
  viewport: React.MutableRefObject<Viewport>
  diagram: Diagram
  selection: string[]
  active: string
  showClosed: boolean
  full: boolean
  showLinks: boolean
  onFull: () => void
  select: (id: string, extend: boolean, range: boolean) => void
  open: (path: string) => void
  focus: (r: Review) => void
}
export const threadKey = (r: Review) => (r.ownerProposalId ?? '') + ':' + r.id

export function DiagramLinks({ diagram, open }: Pick<Props, 'diagram' | 'open'>) {
  if (diagram.deleted || !diagram.links.length) return null
  return (
    <details className="links" onClick={(e) => e.stopPropagation()}>
      <summary>
        <ArrowUpRight />
        图中链接 · {diagram.links.length}
      </summary>
      {diagram.links.map((link, i) => {
        const label = 'L' + link.line + ' · ' + link.anchor + '　' + link.label
        return link.external && !link.error ? (
          <a key={i} href={link.external} target="_blank" rel="noopener noreferrer" title={link.external}>
            {label} ↗
          </a>
        ) : (
          <button
            key={i}
            disabled={!!link.error || !link.target}
            onClick={() => open(link.target!)}
            title={link.error || link.target}
          >
            {label}
            {link.error && ' · ' + link.error}
          </button>
        )
      })}
    </details>
  )
}

export function Canvas({
  diagram: d,
  viewport,
  selection,
  active,
  showClosed,
  full,
  showLinks,
  onFull,
  select,
  open,
  focus,
}: Props) {
  const container = useRef<HTMLDivElement>(null)
  const picture = useRef<HTMLDivElement>(null)
  const [rendered, setRendered] = useState('')
  const [error, setError] = useState('')
  const [scale, setScale] = useState(viewport.current.scale)
  const [pan, setPan] = useState(viewport.current.pan)
  const [size, setSize] = useState<Size>({ width: 800, height: 600 })
  const [view, setView] = useState<Size>({ width: 800, height: 600 })
  const drag = useRef<{ x: number; y: number; startX: number; startY: number; didMove: boolean } | null>(null)
  const reset = () => {
    setPan({ x: 0, y: 0 })
    setScale(1)
  }
  const adjust = (n: number) => setScale((k) => Math.max(0.25, Math.min(6, k * n)))
  const zoom =
    Math.min(
      1.35,
      Math.max(0.1, (size.width - 90) / view.width),
      Math.max(0.1, (size.height - 116) / view.height),
    ) * scale
  useEffect(() => {
    const element = container.current!
    const observer = new ResizeObserver(([entry]) => setSize(entry.contentRect))
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      adjust(e.deltaY < 0 ? 1.1 : 1 / 1.1)
    }
    element.addEventListener('wheel', wheel, { passive: false })
    observer.observe(element)
    return () => {
      observer.disconnect()
      element.removeEventListener('wheel', wheel)
    }
  }, [])
  React.useLayoutEffect(() => {
    viewport.current = { scale, pan }
  }, [viewport, scale, pan])
  useEffect(() => {
    let stale = false
    setError('')
    setRendered('')
    const element = picture.current!
    element.replaceChildren()
    queue = queue.then(async () => {
      if (stale) return
      try {
        if (!mermaid) throw Error('离线渲染资源未能加载')
        if (/^\s*%%\s*\{\s*init\b|^\s*---\s*$/im.test(d.body)) throw Error('已禁用图内配置')
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          suppressErrorRendering: true,
          theme: 'base',
          themeVariables: {
            fontFamily: '"Segoe UI","Microsoft YaHei",sans-serif',
            fontSize: '15px',
            primaryColor: '#f7faff',
            primaryBorderColor: '#98afcb',
            primaryTextColor: '#27394c',
            lineColor: '#8092a7',
            secondaryColor: '#ecf8f4',
            tertiaryColor: '#f3f8fc',
            edgeLabelBackground: '#f9fbfc',
            clusterBkg: '#eff5fb',
            clusterBorder: '#b7c5d5',
            actorBkg: '#e2f6f2',
            actorBorder: '#59a99f',
            signalColor: '#445468',
          },
          flowchart: {
            useMaxWidth: false,
            htmlLabels: true,
            curve: 'basis',
            nodeSpacing: 64,
            rankSpacing: 48,
            padding: 14,
          },
          sequence: { useMaxWidth: false },
          class: { useMaxWidth: false },
          state: { useMaxWidth: false },
          er: { useMaxWidth: false },
        })
        const { svg } = await mermaid.render('arch-diagram-' + ++counter, d.body)
        if (stale) return
        const template = document.createElement('template')
        template.innerHTML = svg
        const root = template.content.querySelector('svg')
        if (!root) throw Error('无法获得 SVG')
        root
          .querySelectorAll('script,iframe,object,embed,image,img,video,audio,form,animate,set')
          .forEach((el) => el.remove())
        root.querySelectorAll('*').forEach((el) => {
          if (el.localName === 'a') el.removeAttribute('target')
          for (const attr of [...el.attributes]) {
            if (/^on/i.test(attr.name) || /(^|:)href$/i.test(attr.name)) el.removeAttribute(attr.name)
          }
        })
        const box = root.viewBox.baseVal
        setView({ width: box.width || 700, height: box.height || 480 })
        root.style.maxWidth = 'none'
        root.style.overflow = 'visible'
        root.setAttribute('width', '100%')
        root.setAttribute('height', '100%')
        element.replaceChildren(root)
        setRendered(d.body)
      } catch (err) {
        if (!stale) setError(String(err))
      }
    })
    return () => {
      stale = true
    }
  }, [d.body])
  useEffect(() => {
    const svg = picture.current?.querySelector('svg')
    if (!svg || !rendered) return
    const index = stampInteractiveTargets(svg)
    for (const [key, el] of index) {
      if (!d.anchors.includes(key)) continue
      el.setAttribute('tabindex', '0')
      el.setAttribute('role', 'button')
      el.setAttribute('aria-label', '选择 ' + key)
    }
    renderSvgAnnotationOverlays(svg, index, {
      annotations: d.reviews.map((r) => ({
        ...r,
        id: threadKey(r),
        targets: r.targets.filter((key) => !r.unbound.includes(key)),
      })),
      showResolved: showClosed,
      activeAnnotationId: active,
      selectedTargets: selection,
      annotateMode: false,
      kindLabels,
    })
    svg.querySelectorAll('[data-go]').forEach((el) => el.remove())
    for (const link of d.links) {
      if (!link.target || link.error) continue
      const el = index.get(link.anchor)
      if (!el) continue
      const box = el.getBoundingClientRect(),
        matrix = svg.getScreenCTM()?.inverse()
      if (!matrix || !box.width) continue
      const point = new DOMPoint(box.right, box.bottom).matrixTransform(matrix)
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g')
      g.setAttribute('transform', 'translate(' + point.x + ' ' + point.y + ')')
      g.setAttribute('data-go', link.target)
      g.setAttribute('role', 'link')
      g.setAttribute('tabindex', '0')
      g.setAttribute('aria-label', '下钻 ' + link.label)
      g.innerHTML =
        '<circle r="10" fill="#0d8278" stroke="white" stroke-width="2"/><path d="M-3 3 3 -3 M-3 -3H3V3" fill="none" stroke="white" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'
      svg.append(g)
    }
  }, [d, rendered, active, showClosed, selection])
  function pick(e: React.MouseEvent | React.KeyboardEvent) {
    e.preventDefault()
    if (drag.current?.didMove) {
      drag.current = null
      return
    }
    const el =
      e.target instanceof Element ? e.target : e.target instanceof Node ? e.target.parentElement : null
    if (!el) return
    const go = el.closest('[data-go]')?.getAttribute('data-go')
    if (go) {
      open(go)
      return
    }
    const pin = el.closest('[data-arch-annotation-id]')?.getAttribute('data-arch-annotation-id')
    const item = d.reviews.find((t) => threadKey(t) === pin)
    if (item) {
      focus(item)
      return
    }
    const id = el.closest('[data-arch-node-id]')?.getAttribute('data-arch-node-id')
    if (id && d.anchors.includes(id)) select(id, e.ctrlKey || e.metaKey || e.shiftKey, e.shiftKey)
    else select('', false, false)
  }
  return (
    <div
      ref={container}
      className="canvas"
      onPointerDown={(e) => {
        if (
          e.button !== 0 ||
          (e.target as Element).closest('button,[data-arch-node-id],[data-go],[data-arch-annotation-id]')
        )
          return
        drag.current = { x: e.clientX, y: e.clientY, startX: pan.x, startY: pan.y, didMove: false }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const start = drag.current
        if (!start || !e.currentTarget.hasPointerCapture(e.pointerId)) return
        const x = e.clientX - start.x,
          y = e.clientY - start.y
        if (Math.abs(x) + Math.abs(y) > 3) start.didMove = true
        if (start.didMove) setPan({ x: start.startX + x, y: start.startY + y })
      }}
      onClick={pick}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && (e.target as Element).closest('svg')) pick(e)
      }}
    >
      {error ? (
        <div className="empty">
          <TriangleAlert />
          <b>图形渲染失败</b>
          <pre>{error}</pre>
        </div>
      ) : (
        !rendered && <div className="loading">正在绘图…</div>
      )}
      <div
        className="picture"
        ref={picture}
        style={{
          width: view.width * zoom,
          height: view.height * zoom,
          transform: 'translate(calc(-50% + ' + pan.x + 'px), calc(-50% + ' + pan.y + 'px))',
        }}
      />
      <div className="zoom row" onClick={(e) => e.stopPropagation()}>
        <button title="缩小" onClick={() => adjust(1 / 1.2)}>
          <Minus />
        </button>
        <button className="percent" title="适应画布" onClick={reset}>
          {Math.round(zoom * 100)}%
        </button>
        <button title="放大" onClick={() => adjust(1.2)}>
          <Plus />
        </button>
        <i />
        <button title="适应窗口" onClick={reset}>
          <Scan />
        </button>
        <button title={full ? '退出专注' : '专注模式'} onClick={onFull}>
          {full ? <X /> : <Maximize2 />}
        </button>
      </div>
      {showLinks && <DiagramLinks diagram={d} open={open} />}
    </div>
  )
}

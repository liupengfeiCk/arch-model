// @vitest-environment jsdom

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createElement } from 'react'
import { ArchWebView, type ArchWebViewProps } from '../src/ui/ArchWebView.tsx'
import type { ArchTree, Diagram } from '../src/ui/types.ts'
import type { ArchModelLocaleKey } from '../src/ui/locales.ts'

afterEach(() => {
  cleanup()
  delete (window as { mermaid?: unknown }).mermaid
  vi.restoreAllMocks()
})

beforeAll(() => {
  const svgProto = window.SVGElement.prototype as unknown as {
    getBBox?: () => { x: number; y: number; width: number; height: number }
    getScreenCTM?: () => null
    getBoundingClientRect?: () => DOMRect
  }
  Object.defineProperty(svgProto, 'getBoundingClientRect', {
    configurable: true,
    writable: true,
    value: function getBoundingClientRect() {
      return {
        x: 10, y: 10, left: 10, top: 10, right: 130, bottom: 50, width: 120, height: 40,
        toJSON: () => ({}),
      } as DOMRect
    },
  })
  Object.defineProperty(svgProto, 'getBBox', {
    configurable: true,
    writable: true,
    value: function getBBox() {
      return { x: 10, y: 10, width: 120, height: 40 }
    },
  })
  Object.defineProperty(svgProto, 'getScreenCTM', {
    configurable: true,
    writable: true,
    value: function getScreenCTM() {
      return null
    },
  })
})

const t = ((key: ArchModelLocaleKey): string => key) as (key: ArchModelLocaleKey) => string

const tree: ArchTree = {
  rootDir: '/repo/.arch',
  nodes: [
    { name: 'flow.mmd', path: 'flow.mmd', type: 'DIAGRAM', kind: 'FLOW', children: [] },
    {
      name: 'impl',
      path: 'impl',
      type: 'DIR',
      children: [
        { name: 'seq.mmd', path: 'impl/seq.mmd', type: 'DIAGRAM', kind: 'SEQUENCE', children: [] },
      ],
    },
  ],
}

const MERMAID_SVG = [
  '<svg id="arch-mmd-test" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 480 240">',
  '  <a href="./impl/seq.mmd" target="_top" xlink:href="./impl/seq.mmd">',
  '    <g class="node" id="flowchart-Foo-0" data-id="Foo">',
  '      <rect x="10" y="10" width="120" height="40"></rect>',
  '      <text x="20" y="35">Foo</text>',
  '    </g>',
  '  </a>',
  '  <a href="https://example.com/docs" target="_blank" xlink:href="https://example.com/docs">',
  '    <g class="node" id="flowchart-Bar-1" data-id="Bar">',
  '      <rect x="220" y="10" width="120" height="40"></rect>',
  '      <text x="230" y="35">Bar</text>',
  '    </g>',
  '  </a>',
  '  <a href="https://example.com/raw" target="_blank">',
  '    <text x="10" y="120">Docs</text>',
  '  </a>',
  '</svg>',
].join('\n')

function renderArchWebView() {
  const getTree = vi.fn(async () => ({ ok: true as const, value: tree }))
  const getDiagram = vi.fn(async (_target: unknown, path: string) => ({
    ok: true as const,
    value: {
      path,
      kind: path.endsWith('seq.mmd') ? 'SEQUENCE' : 'FLOW',
      mermaid: 'flowchart LR\n  Foo --> Bar',
      annotations: [],
    } satisfies Diagram,
  }))
  const unsubscribe = vi.fn()
  const subscribeChanges = vi.fn(() => Object.assign(unsubscribe, { rebind: vi.fn() }))
  const wire = {
    getTree,
    getDiagram,
    subscribeChanges,
    getVoiceStatus: vi.fn(async () => ({ ok: false as const, error: { code: 'unavailable', message: 'no voice' } })),
  }
  const props = {
    sessionId: 's1',
    useSessions: (select: (state: unknown) => unknown) => select({ byId: { s1: { cwd: '/repo' } } }),
    useSession: (select: (state: unknown) => unknown) => select({
      running: false,
      removed: false,
      subagent: null,
      pendingSubmissions: [],
    }),
    useConversation: () => undefined,
    useTabInfo: () => ({ tab: { actions: { bindCommands: () => () => {} } } }),
    useProjection: () => undefined,
    useAccess: () => true,
    renderFactorySlot: () => null,
    wire,
    t,
  } as unknown as ArchWebViewProps
  return { ...render(createElement(ArchWebView, props)), getTree, getDiagram }
}

async function renderReady() {
  const result = renderArchWebView()
  await waitFor(() => {
    expect(result.container.querySelector('[data-arch-state="rendered"] svg')).toBeTruthy()
    expect(result.container.querySelector('a[data-arch-href]')).toBeTruthy()
  })
  const stage = result.container.querySelector('[data-arch-state="rendered"]') as HTMLElement
  const internalAnchor = result.container.querySelector('a[data-arch-clickable="true"]') as Element
  const externalAnchors = Array.from(result.container.querySelectorAll('a[data-arch-clickable="external"]')) as Element[]
  const externalAnchor = result.container.querySelector('a[href="https://example.com/docs"]') as Element
  const nodeFoo = result.container.querySelector('g[data-arch-node-id="Foo"]') as Element
  const nodeBar = result.container.querySelector('g[data-arch-node-id="Bar"]') as Element
  return { ...result, stage, internalAnchor, externalAnchors, externalAnchor, nodeFoo, nodeBar }
}

function dispatchClick(target: EventTarget): MouseEvent {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true })
  target.dispatchEvent(event)
  return event
}

function dragStage(stage: HTMLElement): void {
  fireEvent.mouseDown(stage, { button: 0, clientX: 10, clientY: 10 })
  fireEvent.mouseMove(stage, { clientX: 40, clientY: 40 })
  fireEvent.mouseUp(stage)
}

describe('SVG anchor navigation guard', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'mermaid', {
      configurable: true,
      writable: true,
      value: {
        initialize: vi.fn(),
        render: vi.fn(async () => ({ svg: MERMAID_SVG })),
      },
    })
  })

  it('removes native href/xlink:href/target from internal diagram links and keeps data-arch-href', async () => {
    const { internalAnchor, externalAnchor, externalAnchors, container } = await renderReady()

    expect(internalAnchor.getAttribute('data-arch-href')).toBe('./impl/seq.mmd')
    expect(internalAnchor.hasAttribute('href')).toBe(false)
    expect(internalAnchor.hasAttribute('xlink:href')).toBe(false)
    expect(internalAnchor.hasAttribute('target')).toBe(false)
    expect(internalAnchor.getAttribute('data-arch-clickable')).toBe('true')
    expect(internalAnchor.querySelector('title')?.textContent).toContain('impl/seq.mmd')

    expect(externalAnchors).toHaveLength(2)
    expect(externalAnchor.getAttribute('href')).toBe('https://example.com/docs')
    expect(externalAnchor.getAttribute('xlink:href')).toBe('https://example.com/docs')
    expect(externalAnchor.getAttribute('target')).toBe('_blank')
    expect(externalAnchor.getAttribute('data-arch-clickable')).toBe('external')

    await waitFor(() => {
      const hit = container.querySelector('[data-arch-link-hit]')
      expect(hit?.getAttribute('data-arch-link-href')).toBe('./impl/seq.mmd')
    })
  })

  it('prevents native navigation when a pan drag ends on an anchor', async () => {
    const { stage, internalAnchor, externalAnchor } = await renderReady()

    dragStage(stage)
    expect(dispatchClick(externalAnchor).defaultPrevented).toBe(true)

    dragStage(stage)
    expect(dispatchClick(internalAnchor).defaultPrevented).toBe(true)
  })

  it('prevents native navigation when clicking an anchor edge in annotate mode', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    const { externalAnchor, container } = await renderReady()

    fireEvent.click(screen.getByTitle('review.annotateTooltip'))
    await waitFor(() => {
      expect(container.querySelector('[data-arch-link-hit]')?.getAttribute('data-arch-link-href')).toBe('./impl/seq.mmd')
    })
    const click = dispatchClick(externalAnchor)
    expect(click.defaultPrevented).toBe(true)
    expect(openSpy).not.toHaveBeenCalled()
  })

  it('prevents native navigation when the click target is a text child of an anchor', async () => {
    const { externalAnchor, container } = await renderReady()

    const rawTextAnchor = container.querySelector('a[href="https://example.com/raw"]') as Element
    const rawText = rawTextAnchor.querySelector('text')?.firstChild ?? null
    expect(rawText?.nodeType).toBe(Node.TEXT_NODE)
    expect(dispatchClick(rawText as Node).defaultPrevented).toBe(true)

    const nodeText = externalAnchor.querySelector('text')?.firstChild ?? null
    expect(nodeText?.nodeType).toBe(Node.TEXT_NODE)
    expect(dispatchClick(nodeText as Node).defaultPrevented).toBe(true)
  })

  it('selects a node on single click and opens internal/external links only via explicit actions', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
    const { stage, container, nodeFoo, nodeBar, getDiagram } = await renderReady()

    fireEvent.click(nodeFoo)
    await waitFor(() => {
      expect(container.querySelector('[data-arch-selection-bar]')).toBeTruthy()
    })
    fireEvent.click(container.querySelector('[data-arch-action-open-link]') as Element)
    await waitFor(() => {
      expect(getDiagram.mock.calls.some(call => call[1] === 'impl/seq.mmd')).toBe(true)
    })
    expect(openSpy).not.toHaveBeenCalled()

    await waitFor(() => {
      expect(container.querySelector('a[data-arch-href]')).toBeTruthy()
    })
    fireEvent.click(nodeBar)
    await waitFor(() => {
      expect(container.querySelector('[data-arch-selection-bar]')).toBeTruthy()
    })
    const keyEvent = new KeyboardEvent('keydown', { key: 'Enter', altKey: true, bubbles: true, cancelable: true })
    stage.dispatchEvent(keyEvent)
    expect(keyEvent.defaultPrevented).toBe(true)
    expect(openSpy).toHaveBeenCalledWith('https://example.com/docs', '_blank', 'noopener,noreferrer')
  })

  it('navigates in-canvas when clicking the drill-down badge', async () => {
    const { container, getDiagram } = await renderReady()
    const hit = await waitFor(() => {
      const el = container.querySelector('[data-arch-link-hit]')
      expect(el).toBeTruthy()
      return el as Element
    })
    const click = dispatchClick(hit)
    expect(click.defaultPrevented).toBe(true)
    await waitFor(() => {
      expect(getDiagram.mock.calls.some(call => call[1] === 'impl/seq.mmd')).toBe(true)
    })
  })
})

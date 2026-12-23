import { afterEach, describe, expect, it, vi } from 'vitest'
import { createArchModelWireClient, type LiveFramePayload } from '../src/ui/wire-client.ts'
import type { ArchTree } from '../src/dto/view.ts'
import type { ClientConnectionRpc } from '@deepseek-ai/dsh-client-connection/client'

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
})

describe('arch-model browser wire client live selection contract', () => {
  it('subscribes with proposalId, forwards first/changed/error frames and rebinds while keeping shared watcher alive', () => {
    globalThis.EventSource = FakeEventSource as unknown as typeof EventSource
    const wire = createArchModelWireClient({ call: vi.fn() } as unknown as ClientConnectionRpc)
    const trees: ArchTree[] = []
    const frames: LiveFramePayload[] = []
    const errors: string[] = []
    const statuses: boolean[] = []
    const subscription = wire.subscribeChanges(
      { workspaceRoot: '/repo' },
      {
        onTree: tree => trees.push(tree),
        onFrame: frame => frames.push(frame),
        onError: message => errors.push(message),
        onStatus: status => statuses.push(status),
      },
      'p1',
    )
    expect(FakeEventSource.instances).toHaveLength(1)
    expect(FakeEventSource.instances[0]!.url).toContain('proposalId=p1')

    const source = FakeEventSource.instances[0]!
    source.emit('open')
    const tree = { rootDir: '/repo/.arch', nodes: [], proposalId: 'p1', candidateCleared: true } as ArchTree
    source.emit('ready', {
      type: 'ready',
      proposalId: 'p1',
      tree,
      candidateInvalid: false,
      candidateCleared: true,
      error: null,
      timestamp: 1,
    })
    expect(trees).toEqual([tree])
    expect(frames.at(-1)).toMatchObject({
      type: 'ready',
      proposalId: 'p1',
      candidateCleared: true,
      timestamp: 1,
    })
    expect(statuses).toEqual([true])

    subscription.rebind('p2')
    expect(FakeEventSource.instances).toHaveLength(2)
    const next = FakeEventSource.instances[1]!
    expect(next.url).toContain('proposalId=p2')
    expect(source.closed).toBe(true)
    next.emit('changed', {
      type: 'changed',
      proposalId: 'p2',
      tree: { rootDir: '/repo/.arch', nodes: [], proposalId: 'p2' },
      candidateInvalid: false,
      candidateCleared: false,
      error: null,
      timestamp: 2,
    })
    expect(frames.at(-1)?.proposalId).toBe('p2')
    next.emit('heartbeat', {
      type: 'heartbeat',
      proposalId: 'p2',
      tree: null,
      candidateInvalid: false,
      candidateCleared: false,
      error: null,
      timestamp: 3,
    })
    expect(frames.at(-1)?.type).toBe('heartbeat')
    next.emit('error', {
      type: 'error',
      proposalId: 'p2',
      tree: null,
      candidateInvalid: false,
      candidateCleared: false,
      error: { code: 'read-failed', message: 'boom' },
      timestamp: 4,
    })
    expect(errors).toEqual(['boom'])
    next.emit('error')
    expect(statuses.at(-1)).toBe(false)

    subscription()
    expect(next.closed).toBe(true)
  })

  it('rejects legacy partial frames instead of dispatching callbacks with optional fallbacks', () => {
    globalThis.EventSource = FakeEventSource as unknown as typeof EventSource
    const wire = createArchModelWireClient({ call: vi.fn() } as unknown as ClientConnectionRpc)
    const trees: ArchTree[] = []
    const frames: LiveFramePayload[] = []
    const errors: string[] = []
    const subscription = wire.subscribeChanges(
      { workspaceRoot: '/repo' },
      {
        onTree: tree => trees.push(tree),
        onFrame: frame => frames.push(frame),
        onError: message => errors.push(message),
      },
    )
    const source = FakeEventSource.instances[0]!
    // Missing required candidate markers/error field and legacy omitted fields.
    source.emit('ready', { type: 'ready', proposalId: null, tree: { rootDir: '/repo/.arch', nodes: [] }, timestamp: 1 })
    source.emit('error', { type: 'error', proposalId: null, error: { message: 'legacy' }, timestamp: 2 })
    expect(trees).toEqual([])
    expect(frames).toEqual([])
    expect(errors).toEqual([])
    // A complete strict error frame is accepted.
    source.emit('error', {
      type: 'error',
      proposalId: null,
      tree: null,
      candidateInvalid: false,
      candidateCleared: false,
      error: { code: 'ambiguous', message: 'strict' },
      timestamp: 3,
    })
    expect(errors).toEqual(['strict'])
    subscription()
  })
})

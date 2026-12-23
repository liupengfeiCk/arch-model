import { describe, expect, it } from 'vitest'
import { ViewStream, type ViewStreamFrame } from '../src/view-stream.ts'
import { ArchAmbiguityError, ArchNoWorkspaceError, type ArchTree } from '../src/types.ts'
import { LiveFrameContractError, parseLiveFramePayload } from '../src/dto/stream.ts'
import type { ViewQueryOperations } from '../src/view-query.ts'
import type { WorkspaceStore } from '../src/workspace-store.ts'

function tree(proposalId?: string, extra: Partial<ArchTree> = {}): ArchTree {
  return {
    rootDir: '/repo/.arch',
    nodes: [{ name: 'context.mmd', path: 'context.mmd', type: 'DIAGRAM', kind: 'OVERVIEW', children: [] }],
    ...(proposalId !== undefined ? { proposalId } : {}),
    ...extra,
  }
}

function fakeRuntime(options?: {
  workspace?: string | undefined
  query?: (target: unknown, proposalId?: string) => Promise<ArchTree>
}): {
  store: WorkspaceStore
  query: ViewQueryOperations
  watched: string[]
  released: number[]
  listeners: (() => void)[]
  queryCalls: (string | undefined)[]
} {
  const watched: string[] = []
  const released: number[] = []
  const listeners: (() => void)[] = []
  const queryCalls: (string | undefined)[] = []
  const store = {
    async resolveWorkspaceRoot() {
      return 'workspace' in (options ?? {}) ? options?.workspace : '/repo'
    },
    watch(root: string, listener: () => void) {
      const index = watched.length
      watched.push(root)
      listeners.push(listener)
      return () => { released.push(index) }
    },
  } as unknown as WorkspaceStore
  const query = {
    async getTree(_target: unknown, proposalId?: string) {
      queryCalls.push(proposalId)
      if (options?.query !== undefined) return await options.query(_target, proposalId)
      return tree(proposalId)
    },
    async readDiagram() {
      throw new Error('not used')
    },
  } as unknown as ViewQueryOperations
  return { store, query, watched, released, listeners, queryCalls }
}

describe('ViewStream deep module', () => {
  it('pushes ready frames, rebinds selection without reacquiring the shared watcher, and releases on close', async () => {
    const runtime = fakeRuntime()
    const stream = new ViewStream(runtime.store, runtime.query)
    const frames: ViewStreamFrame[] = []
    const subscription = await stream.open(
      { workspaceRoot: '/repo' },
      { proposalId: 'p1', heartbeatMs: 10_000, onFrame: frame => frames.push(frame) },
    )
    expect(runtime.watched).toEqual(['/repo'])
    expect(frames).toHaveLength(1)
    expect(frames[0]).toMatchObject({
      type: 'ready',
      proposalId: 'p1',
      candidateInvalid: false,
      candidateCleared: false,
      error: null,
    })
    expect(frames[0]!.tree?.proposalId).toBe('p1')

    await subscription.rebind('p2')
    expect(runtime.watched).toEqual(['/repo'])
    expect(runtime.queryCalls).toEqual(['p1', 'p2'])
    expect(frames.at(-1)).toMatchObject({ type: 'ready', proposalId: 'p2' })
    expect(frames.at(-1)!.tree?.proposalId).toBe('p2')

    runtime.listeners[0]!()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(frames.at(-1)).toMatchObject({ type: 'changed', proposalId: 'p2' })

    subscription.close()
    expect(runtime.released).toEqual([0])
  })

  it('projects candidate fallback markers and emits classified error frames while preserving the service', async () => {
    const runtime = fakeRuntime({
      query: async (_target, proposalId) => {
        if (proposalId === 'ambiguous') {
          throw new ArchAmbiguityError('multiple roots', ['a/.arch', 'b/.arch'])
        }
        if (proposalId === 'broken') throw new Error('read failed')
        if (proposalId === 'stale') return tree(proposalId, { candidateInvalid: true })
        if (proposalId === 'cleared') return tree(proposalId, { candidateCleared: true })
        return tree(proposalId)
      },
    })
    const stream = new ViewStream(runtime.store, runtime.query)
    const frames: ViewStreamFrame[] = []
    const subscription = await stream.open(
      { workspaceRoot: '/repo' },
      { proposalId: 'stale', heartbeatMs: 10_000, onFrame: frame => frames.push(frame) },
    )
    expect(frames[0]).toMatchObject({
      type: 'ready',
      proposalId: 'stale',
      candidateInvalid: true,
      candidateCleared: false,
      error: null,
      tree: { candidateInvalid: true },
    })

    await subscription.rebind('cleared')
    expect(frames.at(-1)).toMatchObject({
      type: 'ready',
      proposalId: 'cleared',
      candidateInvalid: false,
      candidateCleared: true,
      error: null,
      tree: { candidateCleared: true },
    })
    await subscription.rebind('ambiguous')
    expect(frames.at(-1)).toMatchObject({
      type: 'error',
      proposalId: 'ambiguous',
      tree: null,
      error: { code: 'ambiguous' },
    })
    await subscription.rebind('broken')
    expect(frames.at(-1)).toMatchObject({ type: 'error', error: { code: 'read-failed', message: 'read failed' } })
    subscription.close()
  })

  it('emits strict complete heartbeat frames and parser rejects partial/legacy payloads', async () => {
    const runtime = fakeRuntime()
    const stream = new ViewStream(runtime.store, runtime.query)
    const frames: ViewStreamFrame[] = []
    const subscription = await stream.open(
      { workspaceRoot: '/repo' },
      { heartbeatMs: 5, onFrame: frame => frames.push(frame) },
    )
    await new Promise(resolve => setTimeout(resolve, 20))
    const heartbeat = frames.find(frame => frame.type === 'heartbeat')
    expect(heartbeat).toBeDefined()
    expect(heartbeat).toEqual({
      type: 'heartbeat',
      proposalId: null,
      tree: null,
      candidateInvalid: false,
      candidateCleared: false,
      error: null,
      timestamp: expect.any(Number),
    })
    subscription.close()

    const ready = frames.find(frame => frame.type === 'ready')!
    expect(parseLiveFramePayload(ready)).toEqual(ready)
    expect(() => parseLiveFramePayload({
      type: 'ready',
      proposalId: null,
      tree: { rootDir: '/repo/.arch', nodes: [] },
      candidateInvalid: false,
      candidateCleared: false,
      timestamp: 1,
    })).toThrow(LiveFrameContractError) // missing required `error` field
    expect(() => parseLiveFramePayload({
      type: 'heartbeat',
      proposalId: null,
      tree: { rootDir: '/repo/.arch', nodes: [] },
      candidateInvalid: false,
      candidateCleared: false,
      error: null,
      timestamp: 1,
    })).toThrow(LiveFrameContractError)
    expect(() => parseLiveFramePayload({
      type: 'error',
      proposalId: null,
      tree: null,
      candidateInvalid: false,
      candidateCleared: false,
      error: { code: 'unknown-code', message: 'boom' },
      timestamp: 1,
    })).toThrow(LiveFrameContractError)
  })

  it('rejects invalid entry without a workspace and isolates subscriber callback failures', async () => {
    const noWorkspace = fakeRuntime({ workspace: undefined })
    await expect(new ViewStream(noWorkspace.store, noWorkspace.query).open(
      { sessionId: 'missing' },
      { onFrame: () => {} },
    )).rejects.toBeInstanceOf(ArchNoWorkspaceError)
    expect(noWorkspace.watched).toEqual([])

    const runtime = fakeRuntime()
    const stream = new ViewStream(runtime.store, runtime.query)
    let received = 0
    const subscription = await stream.open(
      { workspaceRoot: '/repo' },
      {
        heartbeatMs: 10_000,
        onFrame: () => {
          received += 1
          if (received === 1) throw new Error('subscriber failed')
        },
      },
    )
    runtime.listeners[0]!()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(received).toBe(2)
    subscription.close()
  })

  it('starts heartbeat only after the ready frame succeeds', async () => {
    let resolveReady!: (value: ArchTree) => void
    const slowReady = new Promise<ArchTree>((resolve) => { resolveReady = resolve })
    const runtime = fakeRuntime({ query: async () => await slowReady })
    const frames: ViewStreamFrame[] = []
    const opening = new ViewStream(runtime.store, runtime.query).open(
      { workspaceRoot: '/repo' },
      { proposalId: 'slow', heartbeatMs: 5, onFrame: frame => { frames.push(frame) } },
    )
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(frames.filter(frame => frame.type === 'heartbeat')).toEqual([])

    resolveReady(tree('slow'))
    const subscription = await opening
    expect(frames[0]).toMatchObject({ type: 'ready', proposalId: 'slow' })
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(frames.some(frame => frame.type === 'heartbeat')).toBe(true)
    subscription.close()

    let rejectReady!: (reason: unknown) => void
    const failingReady = new Promise<ArchTree>((_resolve, reject) => { rejectReady = reject })
    const errorRuntime = fakeRuntime({ query: async () => await failingReady })
    const errorFrames: ViewStreamFrame[] = []
    const errorOpening = new ViewStream(errorRuntime.store, errorRuntime.query).open(
      { workspaceRoot: '/repo' },
      { proposalId: 'broken', heartbeatMs: 5, onFrame: frame => { errorFrames.push(frame) } },
    )
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(errorFrames.filter(frame => frame.type === 'heartbeat')).toEqual([])
    rejectReady(new Error('first read failed'))
    const errorSubscription = await errorOpening
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(errorFrames.some(frame => frame.type === 'error')).toBe(true)
    expect(errorFrames.filter(frame => frame.type === 'heartbeat')).toEqual([])
    errorSubscription.close()
  })
})

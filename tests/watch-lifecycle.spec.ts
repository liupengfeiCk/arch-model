/**
 * Watch lifecycle recovery spec (r3/r4).
 *
 * `WorkspaceStore` shares one `FsArchModelStore.watch` per workspace, and
 * `FsArchModelStore.watch` must ignore stale events from a replaced watcher
 * while rebuilding failed underlying watchers.
 */

import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type FakeWatcher = {
  path: string
  options: unknown
  listener: (event: string, filename: string | null) => void
  on: (event: string, handler: (...args: unknown[]) => void) => unknown
  emit: (event: string, ...args: unknown[]) => boolean
  emitError: (error: Error) => void
  close: () => void
  closed: boolean
  closeCalls: number
}

const state = vi.hoisted(() => ({
  watchers: [] as FakeWatcher[],
  failRecursive: 0,
}))

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  const { EventEmitter } = await import('node:events')
  return {
    ...actual,
    watch: (path: string, optionsOrListener: unknown, maybeListener?: unknown) => {
      const recursive = typeof optionsOrListener === 'object'
        && optionsOrListener !== null
        && (optionsOrListener as { recursive?: boolean }).recursive === true
      if (recursive && state.failRecursive > 0) {
        state.failRecursive -= 1
        throw new Error('recursive watch unavailable')
      }
      const listener = (typeof optionsOrListener === 'function'
        ? optionsOrListener
        : maybeListener) as (event: string, filename: string | null) => void
      const emitter = new EventEmitter()
      const errorHandlers: ((...args: unknown[]) => void)[] = []
      const watcher: FakeWatcher = {
        path,
        options: optionsOrListener,
        listener,
        on: (event, handler) => {
          if (event === 'error') errorHandlers.push(handler)
          return emitter.on(event, handler)
        },
        emit: (event, ...args) => emitter.emit(event, ...args),
        emitError: (error) => {
          for (const handler of errorHandlers) handler(error)
        },
        close: () => {
          watcher.closeCalls += 1
          watcher.closed = true
          emitter.removeAllListeners()
        },
        closed: false,
        closeCalls: 0,
      }
      state.watchers.push(watcher)
      return watcher as never
    },
  }
})

const { FsArchModelStore } = await import('../src/store.ts')

async function waitFor<T>(fn: () => T | undefined, timeoutMs = 1500): Promise<T> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = fn()
    if (value !== undefined) return value
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for recovery`)
}

describe('FsArchModelStore watch lifecycle', () => {
  let workspace: string
  let archDir: string

  beforeEach(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'dsh-arch-watch-'))
    archDir = join(workspace, '.arch')
    await mkdir(archDir, { recursive: true })
    state.watchers.length = 0
    state.failRecursive = 0
  })

  afterEach(async () => {
    await rm(workspace, { recursive: true, force: true })
  })

  it('rebuilds a failed recursive watcher while keeping the original subscription valid', async () => {
    const store = new FsArchModelStore({ debounceMs: 10 })
    let hits = 0
    const stop = store.watch(workspace, () => { hits += 1 })
    try {
      const first = state.watchers[0]!
      first.emit('error', new Error('watcher failed'))

      const rebuilt = await waitFor(() => state.watchers.length >= 2 ? state.watchers[1] : undefined)
      expect(first.closed).toBe(true)
      expect(rebuilt.path).toBe(first.path)

      // A late change from the replaced watcher must be ignored.
      first.listener('change', '.arch/context.mmd')
      await new Promise(resolve => setTimeout(resolve, 50))
      expect(hits).toBe(0)
      // A late error from the replaced watcher must not close/rebuild again.
      first.emitError(new Error('late watcher failure'))
      expect(first.closeCalls).toBe(1)

      rebuilt.listener('change', '.arch/context.mmd')
      await waitFor(() => (hits >= 1 ? hits : undefined))
    } finally {
      stop()
    }
    expect(state.watchers.at(-1)?.closed).toBe(true)
  })

  it('rebuilds a failed fallback watcher and reattaches its directory', async () => {
    state.failRecursive = 1
    const store = new FsArchModelStore({ debounceMs: 10 })
    let hits = 0
    const stop = store.watch(workspace, () => { hits += 1 })
    try {
      const firstArchWatcher = state.watchers.find(watcher => watcher.path === archDir)
      expect(firstArchWatcher).toBeDefined()

      firstArchWatcher!.emit('error', new Error('fallback watcher failed'))

      const rebuilt = await waitFor(() => {
        const replacements = state.watchers.filter(watcher => watcher.path === archDir && !watcher.closed)
        return replacements.length > 0 ? replacements.at(-1) : undefined
      })
      expect(firstArchWatcher!.closed).toBe(true)
      expect(rebuilt).not.toBe(firstArchWatcher)

      // A late change from the replaced fallback watcher must be ignored.
      firstArchWatcher!.listener('change', '.arch/context.mmd')
      await new Promise(resolve => setTimeout(resolve, 50))
      expect(hits).toBe(0)
      // A late error from the replaced fallback watcher must not close/rebuild again.
      firstArchWatcher!.emitError(new Error('late fallback watcher failure'))
      expect(firstArchWatcher!.closeCalls).toBe(1)

      // Non-recursive fs.watch reports paths relative to the watched directory.
      rebuilt!.listener('change', 'context.mmd')
      await waitFor(() => (hits >= 1 ? hits : undefined))
    } finally {
      stop()
    }
  })
})

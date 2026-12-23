/**
 * Real non-recursive `fs.watch` fallback spec.
 *
 * On platforms without recursive `fs.watch`, `FsArchModelStore.watch` attaches
 * one real watcher per directory under `.arch/`. Those watchers must ignore
 * stale events from replaced watcher generations and must report relative
 * filenames such as `context.mmd`.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type RealWatcherRecord = {
  path: string
  listener: (event: string, filename: string | Buffer | null) => void
  emitter: { emit: (event: string, ...args: unknown[]) => boolean }
}

const state = vi.hoisted(() => ({
  recursiveFailures: 0,
  watchers: [] as RealWatcherRecord[],
}))

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  const actualWatch = actual.watch.bind(actual) as (...args: unknown[]) => unknown
  return {
    ...actual,
    watch: (path: string, optionsOrListener: unknown, maybeListener?: unknown) => {
      const recursive = typeof optionsOrListener === 'object'
        && optionsOrListener !== null
        && (optionsOrListener as { recursive?: boolean }).recursive === true
      if (recursive) {
        state.recursiveFailures += 1
        throw new Error('recursive watch unavailable')
      }
      const options = typeof optionsOrListener === 'function' ? undefined : optionsOrListener
      const listener = (typeof optionsOrListener === 'function'
        ? optionsOrListener
        : maybeListener) as (event: string, filename: string | Buffer | null) => void
      const record = { path, listener, emitter: undefined as unknown as RealWatcherRecord['emitter'] }
      const wrapped = (event: string, filename: string | Buffer | null): void => {
        record.listener(event, filename)
      }
      const watcher = (options === undefined
        ? actualWatch(path, wrapped)
        : actualWatch(path, options, wrapped)) as RealWatcherRecord['emitter']
      record.emitter = watcher
      state.watchers.push(record)
      return watcher
    },
  }
})

const { FsArchModelStore } = await import('../src/store.ts')

async function waitFor<T>(fn: () => T | undefined, timeoutMs = 3000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = fn()
    if (value !== undefined) return value
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for real watcher event`)
}

async function sleep(ms: number): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

describe('FsArchModelStore real fallback watcher', () => {
  let workspace: string
  let archDir: string
  let memoryDir: string

  beforeEach(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'dsh-arch-real-watch-'))
    archDir = join(workspace, '.arch')
    memoryDir = join(archDir, 'memory')
    await mkdir(memoryDir, { recursive: true })
    await writeFile(join(archDir, 'context.mmd'), 'flowchart TD\n  Initial --> Context\n')
    await writeFile(join(memoryDir, 'domain.mmd'), 'flowchart TD\n  Initial --> Domain\n')
    state.recursiveFailures = 0
    state.watchers.length = 0
  })

  afterEach(async () => {
    await rm(workspace, { recursive: true, force: true })
  })

  it('notifies for relative diagram filenames from real per-directory watchers', async () => {
    const store = new FsArchModelStore({ debounceMs: 10 })
    let hits = 0
    const stop = store.watch(workspace, () => { hits += 1 })
    try {
      expect(state.recursiveFailures).toBeGreaterThan(0)
      await sleep(100)
      hits = 0

      await writeFile(join(archDir, 'context.mmd'), 'flowchart TD\n  Updated --> Context\n')
      await waitFor(() => (hits >= 1 ? true : undefined))
      const hitsBeforeNested = hits

      await writeFile(join(memoryDir, 'domain.mmd'), 'flowchart TD\n  Updated --> Domain\n')
      await waitFor(() => (hits > hitsBeforeNested ? true : undefined))
    } finally {
      stop()
    }
  })

  it('ignores a late change from a replaced real watcher and keeps the rebuilt watcher live', async () => {
    const store = new FsArchModelStore({ debounceMs: 10 })
    let hits = 0
    const stop = store.watch(workspace, () => { hits += 1 })
    try {
      await sleep(100)
      hits = 0
      const initialArchWatcher = state.watchers.find(record => record.path === archDir)
      expect(initialArchWatcher).toBeDefined()

      initialArchWatcher!.emitter.emit('error', new Error('real watcher failed'))
      const rebuiltArchWatcher = await waitFor(() => {
        const records = state.watchers.filter(record => record.path === archDir)
        return records.length >= 2 ? records.at(-1) : undefined
      })
      expect(rebuiltArchWatcher).not.toBe(initialArchWatcher)

      // The old watcher generation must no longer schedule a debounced emit.
      initialArchWatcher!.listener('change', 'context.mmd')
      await sleep(60)
      expect(hits).toBe(0)

      await writeFile(join(archDir, 'context.mmd'), 'flowchart TD\n  Rebuilt --> Works\n')
      await waitFor(() => (hits >= 1 ? true : undefined))
    } finally {
      stop()
    }
  })
})

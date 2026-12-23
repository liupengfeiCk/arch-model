/**
 * Workspace storage deep module for project architecture modeling (`.arch/`).
 * It owns workspace/session root resolution, modeling-root discovery, formal
 * diagram path containment, formal read/overwrite, shared filesystem watching,
 * and Git baseline comparison. Internal root/path/store/diff parts stay behind
 * this narrow boundary.
 * Mirrors `WorkspaceStore` in `.arch/arch-model/impl/protocol/class-boundary.mmd`.
 * @module dsh-harness-arch-model-bundle/workspace-store
 */

import { join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-session-projection'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-working-directory'
import { stripAnnotationLines } from './annotations.ts'
import {
  computeDiagramDiff,
  listRawGitChangedDiagrams,
  readHeadDiagram,
  resolveArchGitContext,
  type ArchGitFileStatus,
  type DiagramDiff,
} from './git-diff.ts'
import {
  FsArchLocator,
  FsArchModelStore,
  normalizeArchRelativePath,
  type ArchFileStore,
  type ArchLocator,
  type ArchModelStore,
} from './store.ts'
import {
  ARCH_DIR_NAME,
  ArchAmbiguityError,
  ArchNotFoundError,
  type ArchLocation,
  type ArchModelChangeEvent,
} from './types.ts'

export type ArchModelListener = (event: ArchModelChangeEvent) => void

export type ArchStoreFactory = () => ArchModelStore
export type ArchLocatorFactory = () => ArchLocator

export interface WorkspaceTarget {
  readonly workspaceRoot?: string | undefined
  readonly sessionId?: string | undefined
}

export interface ResolvedDiagramRoot {
  readonly archRoot: string
  readonly cleanPath: string
}

export interface ResolvedTreeRoot {
  readonly rootDir: string
  readonly location: ArchLocation
}

export interface TreeBaselineInspection {
  readonly baselineAvailable: boolean
  readonly statuses: ReadonlyMap<string, ArchGitFileStatus>
}

export interface WorkspaceStoreOptions {
  readonly storeFactory?: ArchStoreFactory
  readonly locatorFactory?: ArchLocatorFactory
}

interface WatchEntry {
  readonly listeners: Set<ArchModelListener>
  readonly stopWatch: () => void
}

function ambiguityError(location: ArchLocation): ArchAmbiguityError {
  return new ArchAmbiguityError(
    `Multiple ${ARCH_DIR_NAME}/ directories found at the same shallowest depth: `
    + `${location.candidates.join(', ')}. Keep a single ${ARCH_DIR_NAME}/ in the workspace or remove the duplicates.`,
    location.candidates,
  )
}

/**
 * Resolve the workspace root directory for a live or persisted DSH Session,
 * matching official `workspaceFiles` resolution order.
 */
async function resolveSessionWorkspaceRoot(
  ctx: Context,
  sessionId: string,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const sid = sessionId as SessionId
  const live = ctx.get('sessions')?.get(sid)
  if (live !== undefined) {
    const wd = ctx.get('workingDirectory')
    if (wd !== undefined) return wd.get(live)
    const sandbox = ctx.get('sandboxPolicy')
    if (sandbox !== undefined) return sandbox.resolve({ session: live }).workspaceRoot
    return live.header.cwd
  }

  const stored = await ctx.get('sessionPersistence')?.stat(sid, signal === undefined ? undefined : { signal })
  if (stored !== undefined) {
    const cached = ctx.get('sessionProjections')
      ?.getProjectionsFromCache(stored.header, ['workingDirectory'])
      ?.values.workingDirectory
    if (typeof cached === 'string' && cached.length > 0) return cached
    if (typeof stored.header.cwd === 'string' && stored.header.cwd.length > 0) return stored.header.cwd
  }

  return ctx.get('sandboxPolicy')?.workspaceRoot ?? ctx.get('workingDirectory')?.defaultDirectory
}

/**
 * Single workspace storage boundary. Callers only see root resolution, formal
 * diagram reads/overwrites, shared watch subscriptions and baseline diffs;
 * root locator, path guard, formal filesystem store and Git diff internals stay
 * private to this module.
 */
export class WorkspaceStore implements ArchFileStore {
  private readonly store: ArchModelStore
  private readonly locator: ArchLocator
  private readonly watchers = new Map<string, WatchEntry>()

  constructor(
    private readonly ctx: Context | undefined,
    options?: WorkspaceStoreOptions,
  ) {
    this.store = (options?.storeFactory ?? (() => new FsArchModelStore()))()
    this.locator = (options?.locatorFactory ?? (() => new FsArchLocator()))()
  }

  /** Resolve target workspace or session to its unique workspace root. */
  async resolveWorkspaceRoot(target: WorkspaceTarget, signal?: AbortSignal): Promise<string | undefined> {
    if (target.workspaceRoot !== undefined && target.workspaceRoot.length > 0) {
      return target.workspaceRoot
    }
    if (target.sessionId !== undefined && target.sessionId.length > 0 && this.ctx !== undefined) {
      return await resolveSessionWorkspaceRoot(this.ctx, target.sessionId, signal)
    }
    return undefined
  }

  /** Resolve the tree root; absent roots fall back to the default workspace `.arch/`. */
  async resolveTreeRoot(workspaceRoot: string): Promise<ResolvedTreeRoot> {
    const location = await this.locator.locate(workspaceRoot)
    if (location.state === 'AMBIGUOUS') throw ambiguityError(location)
    const rootDir = location.archRoot ?? join(resolve(workspaceRoot), ARCH_DIR_NAME)
    return { rootDir, location }
  }

  /** Validate the caller path first, then resolve the existing modeling root. */
  async resolveExistingDiagram(workspaceRoot: string, relativePath: string): Promise<ResolvedDiagramRoot> {
    const cleanPath = normalizeArchRelativePath(relativePath)
    const location = await this.locator.locate(workspaceRoot)
    if (location.state === 'AMBIGUOUS') throw ambiguityError(location)
    if (location.state === 'ABSENT' || location.archRoot === null) {
      throw new ArchNotFoundError(`Diagram not found (no ${ARCH_DIR_NAME}/ directory in workspace): ${cleanPath}`)
    }
    return { archRoot: location.archRoot, cleanPath }
  }

  async listFiles(rootDir: string): Promise<readonly string[]> {
    return await this.store.listFiles(rootDir)
  }

  async read(rootDir: string, relativePath: string): Promise<string> {
    return await this.store.read(rootDir, relativePath)
  }

  async writeExisting(rootDir: string, relativePath: string, content: string): Promise<void> {
    await this.store.writeExisting(rootDir, relativePath, content)
  }

  /**
   * Subscribe to shared workspace changes. Multiple subscribers share one
   * underlying watcher; listener failures are isolated and removing the last
   * subscriber releases the watcher.
   */
  watch(workspaceRoot: string, listener: ArchModelListener): () => void {
    const key = resolve(workspaceRoot)
    let entry = this.watchers.get(key)
    if (entry === undefined) {
      const listeners = new Set<ArchModelListener>()
      const notify = (location: ArchLocation): void => {
        const event: ArchModelChangeEvent = {
          rootDir: location.archRoot ?? join(key, ARCH_DIR_NAME),
          reason: 'changed',
          timestamp: Date.now(),
        }
        for (const cb of [...listeners]) {
          try {
            cb(event)
          } catch {
            // Isolate listener errors from other subscribers.
          }
        }
      }
      const stopWatch = this.store.watch(key, () => {
        void this.locator.locate(key)
          .then(location => notify(location))
          .catch(() => notify({ state: 'ABSENT', archRoot: join(key, ARCH_DIR_NAME), candidates: [] }))
      })
      entry = { listeners, stopWatch }
      this.watchers.set(key, entry)
    }

    entry.listeners.add(listener)
    let active = true
    return () => {
      if (!active) return
      active = false
      const current = this.watchers.get(key)
      if (current === undefined) return
      current.listeners.delete(listener)
      if (current.listeners.size === 0) {
        current.stopWatch()
        this.watchers.delete(key)
      }
    }
  }

  /** Compare current diagram contents with the Git HEAD baseline without counting review comment changes. */
  async inspectTreeChanges(
    rootDir: string,
    contents: ReadonlyMap<string, string>,
  ): Promise<TreeBaselineInspection> {
    const gitCtx = await resolveArchGitContext(rootDir)
    if (!gitCtx.available) {
      return { baselineAvailable: false, statuses: new Map() }
    }
    if (contents.size === 0) {
      return { baselineAvailable: true, statuses: new Map() }
    }

    const rawGitStatuses = await listRawGitChangedDiagrams(gitCtx)
    const statuses = new Map<string, ArchGitFileStatus>()
    await Promise.all([...contents.entries()].map(async ([relPath, content]) => {
      const rawStatus = rawGitStatuses.get(relPath)
      if (rawStatus === 'added') {
        statuses.set(relPath, 'added')
      } else if (rawStatus === 'modified') {
        const headContent = await readHeadDiagram(gitCtx, relPath)
        if (headContent === null) {
          statuses.set(relPath, 'added')
        } else if (stripAnnotationLines(headContent) !== stripAnnotationLines(content)) {
          statuses.set(relPath, 'modified')
        }
      }
    }))
    return { baselineAvailable: true, statuses }
  }

  /** Compute one diagram's baseline diff; unavailable baseline or unchanged bodies produce no diff. */
  async diffDiagram(archRoot: string, cleanPath: string, mermaid: string): Promise<DiagramDiff | undefined> {
    const gitCtx = await resolveArchGitContext(archRoot)
    if (!gitCtx.available) return undefined
    const rawStatuses = await listRawGitChangedDiagrams(gitCtx)
    const rawStatus = rawStatuses.get(cleanPath)
    if (rawStatus === undefined) return undefined
    const headContent = rawStatus === 'added' ? null : await readHeadDiagram(gitCtx, cleanPath)
    const computed = computeDiagramDiff(headContent, mermaid, 'HEAD')
    return computed.fileStatus === 'unchanged' ? undefined : computed
  }

  /** Release every shared watcher owned by this store. */
  dispose(): void {
    for (const entry of this.watchers.values()) {
      entry.stopWatch()
    }
    this.watchers.clear()
  }
}

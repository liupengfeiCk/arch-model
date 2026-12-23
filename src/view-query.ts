/**
 * Read-only view query and projection deep module.
 *
 * Owns tree building, formal/candidate revision projection, annotation reads,
 * baseline diff projection and candidate fallback flags. Callers receive the
 * final `ArchTree` or `Diagram` DTOs and never see sparse overlay contents,
 * tree bookkeeping or diff assembly internals.
 *
 * Mirrors `ViewQuery` in `.arch/arch-model/impl/protocol/class-boundary.mmd`
 * and the query flow in `.arch/arch-model/impl/protocol/seq-query.mmd`.
 *
 * @module dsh-harness-arch-model-bundle/view-query
 */

import type { ArchGitFileStatus } from './git-diff.ts'
import { ProposalOverlay } from './proposal-overlay.ts'
import { ReviewLedger, type ReviewReadPort } from './review-ledger.ts'
import {
  ArchNoWorkspaceError,
  inferDiagramKind,
  type ArchProposalFileStatus,
  type ArchTree,
  type Diagram,
  type TreeNode,
} from './types.ts'
import {
  type WorkspaceStore,
  type WorkspaceTarget,
} from './workspace-store.ts'

export type { ReviewReadPort } from './review-ledger.ts'

export interface ViewQueryOperations {
  getTree(target: WorkspaceTarget, proposalId?: string, signal?: AbortSignal): Promise<ArchTree>
  readDiagram(
    target: WorkspaceTarget,
    relativePath: string,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram>
}

interface MutableDirNode {
  readonly name: string
  readonly path: string
  readonly dirs: Map<string, MutableDirNode>
  readonly files: TreeNode[]
}

/**
 * Build a deterministic, directory-first sorted `TreeNode[]` hierarchy from a
 * flat list of `.arch/`-relative POSIX `.mmd` paths.
 */
export function buildArchTreeNodes(
  relativeFiles: readonly string[],
  openCounts?: ReadonlyMap<string, number>,
  gitStatuses?: ReadonlyMap<string, ArchGitFileStatus>,
  proposalStatuses?: ReadonlyMap<string, ArchProposalFileStatus>,
): readonly TreeNode[] {
  const root: MutableDirNode = {
    name: '',
    path: '',
    dirs: new Map(),
    files: [],
  }

  for (const relPath of relativeFiles) {
    const parts = relPath.split('/').filter(Boolean)
    if (parts.length === 0) continue

    let cursor = root
    for (let i = 0; i < parts.length - 1; i += 1) {
      const segment = parts[i]!
      const nextPath = cursor.path === '' ? segment : `${cursor.path}/${segment}`
      let child = cursor.dirs.get(segment)
      if (child === undefined) {
        child = { name: segment, path: nextPath, dirs: new Map(), files: [] }
        cursor.dirs.set(segment, child)
      }
      cursor = child
    }

    const fileName = parts[parts.length - 1]!
    const open = openCounts?.get(relPath) ?? 0
    const gitStatus = gitStatuses?.get(relPath)
    const proposalStatus = proposalStatuses?.get(relPath)
    cursor.files.push({
      name: fileName,
      path: relPath,
      type: 'DIAGRAM',
      kind: inferDiagramKind(relPath),
      ...(open > 0 ? { openAnnotations: open } : {}),
      ...(gitStatus !== undefined ? { gitStatus } : {}),
      ...(proposalStatus !== undefined ? { proposalStatus } : {}),
      children: [],
    })
  }

  const freeze = (dir: MutableDirNode): TreeNode[] => {
    const dirNodes: TreeNode[] = Array.from(dir.dirs.values())
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((sub) => {
        const children = freeze(sub)
        const totalOpen = children.reduce((sum, item) => sum + (item.openAnnotations ?? 0), 0)
        const totalChanged = children.reduce(
          (sum, item) => sum + (
            item.type === 'DIR'
              ? (item.changedCount ?? 0)
              : (item.gitStatus !== undefined || item.proposalStatus !== undefined ? 1 : 0)
          ),
          0,
        )
        return {
          name: sub.name,
          path: sub.path,
          type: 'DIR' as const,
          ...(totalOpen > 0 ? { openAnnotations: totalOpen } : {}),
          ...(totalChanged > 0 ? { changedCount: totalChanged } : {}),
          children,
        }
      })
    const fileNodes = [...dir.files].sort((a, b) => a.name.localeCompare(b.name))
    return [...dirNodes, ...fileNodes]
  }

  return freeze(root)
}

/**
 * View query deep module. It only reads formal diagrams, candidate overlays,
 * review annotations and baseline diffs; it never writes diagrams or metadata.
 */
export class ViewQuery {
  private readonly store: WorkspaceStore
  private readonly overlay: ProposalOverlay
  private readonly review: ReviewReadPort

  constructor(
    store: WorkspaceStore,
    overlay: ProposalOverlay = new ProposalOverlay(store),
    review?: ReviewReadPort,
  ) {
    this.store = store
    this.overlay = overlay
    this.review = review ?? new ReviewLedger(store, overlay)
  }

  private async resolveWorkspaceRoot(
    target: string | WorkspaceTarget,
    signal?: AbortSignal,
  ): Promise<string> {
    if (typeof target === 'string') return target
    const workspaceRoot = await this.store.resolveWorkspaceRoot(target, signal)
    if (workspaceRoot === undefined) throw new ArchNoWorkspaceError()
    return workspaceRoot
  }

  private collectOpenCounts(contents: ReadonlyMap<string, string>): Map<string, number> {
    const openCounts = new Map<string, number>()
    for (const [relPath, content] of contents) {
      const count = this.review.countOpen(content)
      if (count > 0) openCounts.set(relPath, count)
    }
    return openCounts
  }

  private async buildFormalDiagram(
    archRoot: string,
    cleanPath: string,
    mermaid: string,
  ): Promise<Diagram> {
    const diff = await this.store.diffDiagram(archRoot, cleanPath, mermaid)
    return {
      path: cleanPath,
      kind: inferDiagramKind(cleanPath),
      mermaid,
      annotations: this.review.readAnnotations(mermaid),
      ...(diff !== undefined ? { diff } : {}),
    }
  }

  /**
   * Project the tree for the selected revision. A missing modeling root is an
   * empty non-error tree; root/path/read failures propagate to the boundary.
   */
  async getTree(
    target: string | WorkspaceTarget,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<ArchTree> {
    const workspaceRoot = await this.resolveWorkspaceRoot(target, signal)
    const { rootDir, location } = await this.store.resolveTreeRoot(workspaceRoot)
    const rootMissing = location.state === 'ABSENT'
    const files = rootMissing ? [] : await this.store.listFiles(rootDir)
    const proposals = await this.overlay.listProposals(rootDir, files)
    let fallbackFlags: Pick<ArchTree, 'candidateInvalid' | 'candidateCleared'> = {}
    let selectedProposalId: string | undefined
    const normalizedProposalId = proposalId?.trim()

    if (normalizedProposalId !== undefined && normalizedProposalId.length > 0) {
      const selection = await this.overlay.readTreeState(rootDir, normalizedProposalId, files)
      if (selection.selected === 'candidate') {
        selectedProposalId = selection.proposalId ?? normalizedProposalId
        if (rootMissing) {
          return {
            rootDir,
            nodes: [],
            proposalId: selectedProposalId,
            ...(proposals.length > 0 ? { proposals } : {}),
          }
        }
        const openCounts = this.collectOpenCounts(selection.contents ?? new Map())
        const baseline = await this.store.inspectTreeChanges(rootDir, new Map())
        const statuses = selection.statuses ?? new Map<string, ArchProposalFileStatus>()
        return {
          rootDir,
          nodes: buildArchTreeNodes(selection.files ?? files, openCounts, undefined, statuses),
          ...(baseline.baselineAvailable ? { gitAvailable: true } : {}),
          ...(statuses.size > 0 ? { changedCount: statuses.size } : {}),
          proposalId: selectedProposalId,
          ...(proposals.length > 0 ? { proposals } : {}),
        }
      }
      if (selection.candidateInvalid) fallbackFlags = { candidateInvalid: true }
      else if (selection.candidateCleared) fallbackFlags = { candidateCleared: true }
    }

    if (rootMissing) {
      return {
        rootDir,
        nodes: [],
        ...(proposals.length > 0 ? { proposals } : {}),
        ...fallbackFlags,
      }
    }

    const contents = new Map<string, string>()
    await Promise.all(files.map(async (relPath) => {
      contents.set(relPath, await this.store.read(rootDir, relPath))
    }))
    const openCounts = this.collectOpenCounts(contents)
    const baseline = await this.store.inspectTreeChanges(rootDir, contents)
    const changedCount = baseline.statuses.size
    return {
      rootDir,
      nodes: buildArchTreeNodes(files, openCounts, baseline.statuses),
      ...(baseline.baselineAvailable ? { gitAvailable: true } : {}),
      ...(changedCount > 0 ? { changedCount } : {}),
      ...(proposals.length > 0 ? { proposals } : {}),
      ...fallbackFlags,
    }
  }

  /**
   * Project one effective diagram for the selected revision, including parsed
   * annotation threads, baseline/candidate diff and candidate fallback flags.
   */
  async readDiagram(
    target: string | WorkspaceTarget,
    relativePath: string,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram> {
    const workspaceRoot = await this.resolveWorkspaceRoot(target, signal)
    const { archRoot, cleanPath } = await this.store.resolveExistingDiagram(workspaceRoot, relativePath)

    if (proposalId !== undefined && proposalId.trim().length > 0) {
      const selection = await this.overlay.readDiagram(archRoot, proposalId, cleanPath)
      if (selection.selected === 'formal') {
        const diagram = await this.buildFormalDiagram(archRoot, cleanPath, selection.mermaid)
        return {
          ...diagram,
          ...(selection.candidateInvalid ? { candidateInvalid: true } : {}),
          ...(selection.candidateCleared ? { candidateCleared: true } : {}),
        }
      }
      return {
        path: cleanPath,
        kind: inferDiagramKind(cleanPath),
        mermaid: selection.mermaid,
        annotations: this.review.readAnnotations(selection.mermaid),
        proposalId: selection.proposalId,
        proposalStatus: selection.proposalStatus,
        ...(selection.diff !== undefined ? { diff: selection.diff } : {}),
      }
    }

    const mermaid = await this.store.read(archRoot, cleanPath)
    return await this.buildFormalDiagram(archRoot, cleanPath, mermaid)
  }
}

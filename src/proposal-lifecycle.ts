/**
 * Proposal lifecycle deep module.
 *
 * Owns draft / approved / converging / archived / discarded state transitions
 * and orchestrates adjudication, approval, archive and discard across the
 * ProposalOverlay boundary. It never reads or writes formal diagrams directly.
 *
 * @module dsh-harness-arch-model-bundle/proposal-lifecycle
 */

import { resolve } from 'node:path'
import {
  normalizeProposalId,
  type ProposalConvergenceSnapshot,
  type ProposalLifecycleRecord,
  type ProposalMetadata,
} from './proposal-overlay.ts'
import type {
  ArchEdgeVerdict,
  ArchProposalApproveResult,
  ArchProposalStatus,
  ArchProposalSummary,
} from './types.ts'
import {
  ARCH_DIR_NAME,
  ArchNoWorkspaceError,
  ArchNotFoundError,
} from './types.ts'
import type { ResolvedTreeRoot, WorkspaceTarget } from './workspace-store.ts'

export type ProposalLifecycleState =
  | 'draft'
  | 'approved'
  | 'converging'
  | 'archived'
  | 'discarded'

export class ProposalLifecycleError extends Error {
  readonly code = 'ARCH_PROPOSAL_LIFECYCLE_INVALID' as const
  constructor(message: string) {
    super(message)
    this.name = 'ProposalLifecycleError'
  }
}

/** Narrow overlay face consumed by the lifecycle; no sandbox details leak in. */
export interface ProposalLifecycleOverlay {
  readMetadata(archRoot: string, proposalId: string): Promise<ProposalMetadata>
  updateStatus(archRoot: string, proposalId: string, status: ArchProposalStatus): Promise<void>
  cleanupSiblings(archRoot: string, keepProposalId: string): Promise<readonly string[]>
  inspectSummary(
    archRoot: string,
    proposalId: string,
    baseFiles?: readonly string[],
  ): Promise<ArchProposalSummary>
  inspectConvergence?(
    archRoot: string,
    proposalId: string,
    baseFiles?: readonly string[],
  ): Promise<ProposalConvergenceSnapshot>
  readLifecycleRecord?(
    archRoot: string,
    proposalId: string,
  ): Promise<ProposalLifecycleRecord | undefined>
  writeLifecycleRecord?(
    archRoot: string,
    proposalId: string,
    record: ProposalLifecycleRecord,
  ): Promise<void>
  setEdgeVerdict(
    archRoot: string,
    proposalId: string,
    edgeId: string,
    verdict: ArchEdgeVerdict,
    baseFiles: readonly string[],
  ): Promise<ArchProposalSummary>
  cleanupProposal(archRoot: string, proposalId?: string): Promise<void>
}

/** Workspace/overlay face used by lifecycle actions that accept a request target. */
export interface ProposalWorkspacePort {
  resolveWorkspaceRoot(target: WorkspaceTarget, signal?: AbortSignal): Promise<string | undefined>
  resolveTreeRoot(workspaceRoot: string): Promise<ResolvedTreeRoot>
  listFiles(rootDir: string): Promise<readonly string[]>
}

function remainingDiffCount(summary: ArchProposalSummary): number {
  return summary.modifiedDiagrams.length + summary.addedDiagrams.length + summary.deletedDiagrams.length
}

function summaryFingerprint(summary: ArchProposalSummary): string {
  return JSON.stringify({
    modified: summary.modifiedDiagrams,
    added: summary.addedDiagrams,
    deleted: summary.deletedDiagrams,
    addedNodes: summary.addedNodes,
    removedNodes: summary.removedNodes,
    openAnnotations: summary.openAnnotations,
  })
}

/**
 * Lifecycle state machine and action orchestrator.
 */
export class ProposalLifecycle {
  private readonly states = new Map<string, ProposalLifecycleState>()
  private readonly approvedFingerprints = new Map<string, string>()

  constructor(
    private readonly overlay: ProposalLifecycleOverlay,
    private readonly workspace?: ProposalWorkspacePort,
  ) {}

  private key(archRoot: string, proposalId: string): string {
    return `${resolve(archRoot)}::${proposalId}`
  }

  private workspacePort(): ProposalWorkspacePort {
    const port = (this.workspace ?? this.overlay) as Partial<ProposalWorkspacePort>
    if (
      typeof port.resolveWorkspaceRoot !== 'function'
      || typeof port.resolveTreeRoot !== 'function'
      || typeof port.listFiles !== 'function'
    ) {
      throw new Error('ProposalLifecycle requires a workspace resolver for target actions.')
    }
    return port as ProposalWorkspacePort
  }

  private async resolveRequiredRoot(
    target: WorkspaceTarget,
    signal?: AbortSignal,
  ): Promise<string> {
    const port = this.workspacePort()
    const workspaceRoot = await port.resolveWorkspaceRoot(target, signal)
    if (workspaceRoot === undefined) throw new ArchNoWorkspaceError()
    const { rootDir, location } = await port.resolveTreeRoot(workspaceRoot)
    if (location.state === 'ABSENT') {
      throw new ArchNotFoundError(`No ${ARCH_DIR_NAME}/ directory found in workspace.`)
    }
    return rootDir
  }

  private async resolveOptionalRoot(
    target: WorkspaceTarget,
    signal?: AbortSignal,
  ): Promise<string | undefined> {
    const port = this.workspacePort()
    const workspaceRoot = await port.resolveWorkspaceRoot(target, signal)
    if (workspaceRoot === undefined) return undefined
    const { rootDir, location } = await port.resolveTreeRoot(workspaceRoot)
    if (location.state === 'ABSENT') return undefined
    return rootDir
  }

  private async resolveRequiredContext(
    target: WorkspaceTarget,
    signal?: AbortSignal,
  ): Promise<{ readonly rootDir: string; readonly baseFiles: readonly string[] }> {
    const rootDir = await this.resolveRequiredRoot(target, signal)
    return { rootDir, baseFiles: await this.workspacePort().listFiles(rootDir) }
  }

  /** Update one E_edge verdict for a request target, resolving its modeling root. */
  async setEdgeVerdict(
    archRoot: string,
    proposalId: string,
    edgeId: string,
    verdict: ArchEdgeVerdict,
    baseFiles?: readonly string[],
  ): Promise<ArchProposalSummary>
  async setEdgeVerdict(
    target: WorkspaceTarget,
    proposalId: string,
    edgeId: string,
    verdict: ArchEdgeVerdict,
    signal?: AbortSignal,
  ): Promise<ArchProposalSummary>
  async setEdgeVerdict(
    target: string | WorkspaceTarget,
    proposalId: string,
    edgeId: string,
    verdict: ArchEdgeVerdict,
    baseOrSignal?: readonly string[] | AbortSignal,
  ): Promise<ArchProposalSummary> {
    if (typeof target === 'string') {
      const baseFiles = Array.isArray(baseOrSignal)
        ? baseOrSignal
        : await this.workspacePort().listFiles(target)
      return await this.setEdgeVerdictAtRoot(target, proposalId, edgeId, verdict, baseFiles)
    }
    const { rootDir, baseFiles } = await this.resolveRequiredContext(
      target,
      baseOrSignal as AbortSignal | undefined,
    )
    return await this.setEdgeVerdictAtRoot(rootDir, proposalId, edgeId, verdict, baseFiles)
  }

  private async setEdgeVerdictAtRoot(
    archRoot: string,
    proposalId: string,
    edgeId: string,
    verdict: ArchEdgeVerdict,
    baseFiles: readonly string[],
  ): Promise<ArchProposalSummary> {
    const normalizedId = normalizeProposalId(proposalId)
    const state = await this.stateOf(archRoot, normalizedId, baseFiles)
    if (state !== 'draft') {
      throw new ProposalLifecycleError(
        `Cannot change edge verdict for proposal "${normalizedId}" in state "${state}".`,
      )
    }
    return await this.overlay.setEdgeVerdict(
      archRoot,
      normalizedId,
      edgeId,
      verdict,
      baseFiles,
    )
  }

  private async snapshotConvergence(
    archRoot: string,
    proposalId: string,
    baseFiles?: readonly string[],
  ): Promise<ProposalConvergenceSnapshot> {
    if (this.overlay.inspectConvergence !== undefined) {
      return await this.overlay.inspectConvergence(archRoot, proposalId, baseFiles)
    }
    const summary = await this.overlay.inspectSummary(archRoot, proposalId, baseFiles)
    return { summary, fingerprint: summaryFingerprint(summary) }
  }

  private async readPersistedRecord(
    archRoot: string,
    proposalId: string,
  ): Promise<ProposalLifecycleRecord | undefined> {
    if (this.overlay.readLifecycleRecord === undefined) return undefined
    try {
      return await this.overlay.readLifecycleRecord(archRoot, proposalId)
    } catch {
      return undefined
    }
  }

  private async persistRecord(
    archRoot: string,
    proposalId: string,
    record: ProposalLifecycleRecord,
  ): Promise<void> {
    if (this.overlay.writeLifecycleRecord === undefined) return
    try {
      await this.overlay.writeLifecycleRecord(archRoot, proposalId, record)
    } catch {
      // In-memory transition remains authoritative when the sandbox is read-only.
    }
  }

  /**
   * Inspect the lifecycle state without mutating the proposal. An approved
   * proposal becomes converging once formal target state changes from its
   * approved convergence baseline; that phase is persisted through the overlay.
   */
  async stateOf(
    archRoot: string,
    proposalId: string,
    baseFiles?: readonly string[],
  ): Promise<ProposalLifecycleState> {
    const normalizedId = normalizeProposalId(proposalId)
    const stateKey = this.key(archRoot, normalizedId)
    const tracked = this.states.get(stateKey)
    if (tracked === 'archived' || tracked === 'discarded') return tracked

    const persisted = await this.readPersistedRecord(archRoot, normalizedId)
    if (tracked === 'converging' || persisted?.phase === 'converging') {
      this.states.set(stateKey, 'converging')
      return 'converging'
    }

    let state = tracked
    if (state === undefined) {
      const meta = await this.overlay.readMetadata(archRoot, normalizedId)
      state = meta.status === 'approved' ? 'approved' : 'draft'
      this.states.set(stateKey, state)
    }
    if (state !== 'approved') return state

    let snapshot: ProposalConvergenceSnapshot
    try {
      snapshot = await this.snapshotConvergence(archRoot, normalizedId, baseFiles)
    } catch {
      return 'approved'
    }
    const baseline = persisted?.approvedFingerprint ?? this.approvedFingerprints.get(stateKey)
    if (baseline === undefined) {
      this.approvedFingerprints.set(stateKey, snapshot.fingerprint)
      await this.persistRecord(archRoot, normalizedId, {
        phase: 'approved',
        approvedFingerprint: snapshot.fingerprint,
      })
      return 'approved'
    }
    if (snapshot.fingerprint !== baseline) {
      this.states.set(stateKey, 'converging')
      await this.persistRecord(archRoot, normalizedId, {
        phase: 'converging',
        approvedFingerprint: baseline,
      })
      return 'converging'
    }
    this.approvedFingerprints.set(stateKey, baseline)
    return 'approved'
  }

  /** Approve a request target's proposal after resolving its modeling root and formal baseline. */
  async approveProposal(
    target: WorkspaceTarget,
    proposalId: string,
    signal?: AbortSignal,
  ): Promise<ArchProposalApproveResult> {
    const { rootDir, baseFiles } = await this.resolveRequiredContext(target, signal)
    return await this.approve(rootDir, proposalId, baseFiles)
  }

  /**
   * Discard a proposal through a request target. When no modeling root exists
   * this is a successful no-op; an approved proposal with zero convergence
   * diff takes the archive cleanup path, while unreadable metadata remains
   * explicitly cleanable through discard.
   */
  async discardProposal(
    target: WorkspaceTarget,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const rootDir = await this.resolveOptionalRoot(target, signal)
    if (rootDir === undefined) return
    if (proposalId === undefined || proposalId.trim().length === 0) {
      await this.discard(rootDir, proposalId)
      return
    }
    const baseFiles = await this.workspacePort().listFiles(rootDir)
    let shouldArchive = false
    try {
      const meta = await this.overlay.readMetadata(rootDir, proposalId)
      if (meta.status === 'approved') {
        const summary = await this.overlay.inspectSummary(rootDir, proposalId, baseFiles)
        shouldArchive = remainingDiffCount(summary) === 0
      }
    } catch {
      // Unreadable metadata must not block explicit candidate cleanup.
    }
    if (shouldArchive) {
      await this.archive(rootDir, proposalId, baseFiles)
      return
    }
    await this.discard(rootDir, proposalId)
  }

  /**
   * Draft → Approved. The approved status is written first; sibling cleanup
   * and remaining-diff recalculation are intentionally non-rollback steps.
   */
  async approve(
    archRoot: string,
    proposalId: string,
    baseFiles: readonly string[],
  ): Promise<ArchProposalApproveResult> {
    const normalizedId = normalizeProposalId(proposalId)
    const stateKey = this.key(archRoot, normalizedId)
    const state = await this.stateOf(archRoot, normalizedId)
    if (state !== 'draft') {
      throw new ProposalLifecycleError(
        `Cannot approve proposal "${normalizedId}" from state "${state}".`,
      )
    }

    await this.overlay.updateStatus(archRoot, normalizedId, 'approved')
    this.states.set(stateKey, 'approved')

    const discardedSiblings = await this.overlay.cleanupSiblings(archRoot, normalizedId)

    const snapshot = await this.snapshotConvergence(archRoot, normalizedId, baseFiles)
    this.approvedFingerprints.set(stateKey, snapshot.fingerprint)
    await this.persistRecord(archRoot, normalizedId, {
      phase: 'approved',
      approvedFingerprint: snapshot.fingerprint,
    })
    const summary = snapshot.summary
    return {
      proposalId: summary.id,
      title: summary.title,
      status: 'approved',
      modifiedDiagrams: summary.modifiedDiagrams,
      addedDiagrams: summary.addedDiagrams,
      deletedDiagrams: summary.deletedDiagrams,
      discardedSiblings,
      edgeDecisions: summary.edgeDecisions,
    }
  }

  /**
   * Approved/Converging → Converging → Archived. Remaining convergence diff
   * must be zero; a change from the approved formal baseline moves an approved
   * proposal into converging, and cleanup failure leaves it in converging and
   * preserves the candidate sandbox.
   */
  async archive(
    archRoot: string,
    proposalId: string,
    baseFiles: readonly string[],
  ): Promise<void> {
    const normalizedId = normalizeProposalId(proposalId)
    const stateKey = this.key(archRoot, normalizedId)
    const tracked = this.states.get(stateKey)
    if (tracked === 'archived' || tracked === 'discarded') {
      throw new ProposalLifecycleError(
        `Proposal "${normalizedId}" is already in terminal state "${tracked}".`,
      )
    }
    const persisted = await this.readPersistedRecord(archRoot, normalizedId)
    let state: ProposalLifecycleState
    if (tracked === 'converging' || persisted?.phase === 'converging') {
      state = 'converging'
      this.states.set(stateKey, 'converging')
    } else if (tracked === undefined) {
      const meta = await this.overlay.readMetadata(archRoot, normalizedId)
      state = meta.status === 'approved' ? 'approved' : 'draft'
      this.states.set(stateKey, state)
    } else {
      state = tracked
    }
    if (state !== 'approved' && state !== 'converging') {
      throw new ProposalLifecycleError(
        `Cannot archive proposal "${normalizedId}" from state "${state}".`,
      )
    }

    const snapshot = await this.snapshotConvergence(archRoot, normalizedId, baseFiles)
    if (state === 'approved') {
      const baseline = persisted?.approvedFingerprint ?? this.approvedFingerprints.get(stateKey)
      if (baseline === undefined) {
        this.approvedFingerprints.set(stateKey, snapshot.fingerprint)
        await this.persistRecord(archRoot, normalizedId, {
          phase: 'approved',
          approvedFingerprint: snapshot.fingerprint,
        })
      } else if (snapshot.fingerprint !== baseline) {
        state = 'converging'
        this.states.set(stateKey, 'converging')
        await this.persistRecord(archRoot, normalizedId, {
          phase: 'converging',
          approvedFingerprint: baseline,
        })
      } else {
        this.approvedFingerprints.set(stateKey, baseline)
      }
    }
    const summary = snapshot.summary
    if (remainingDiffCount(summary) > 0) {
      throw new ProposalLifecycleError(
        `Cannot archive proposal "${normalizedId}" while ${remainingDiffCount(summary)} remaining convergence change(s) exist.`,
      )
    }

    if (state !== 'converging') {
      const baseline = persisted?.approvedFingerprint ?? this.approvedFingerprints.get(stateKey)
      this.states.set(stateKey, 'converging')
      await this.persistRecord(archRoot, normalizedId, {
        phase: 'converging',
        ...(baseline !== undefined ? { approvedFingerprint: baseline } : {}),
      })
    }
    await this.overlay.cleanupProposal(archRoot, normalizedId)
    this.states.set(stateKey, 'archived')
  }

  /**
   * Draft/Approved → Discarded. Cleanup failure preserves the candidate
   * sandbox and leaves the prior state untouched; terminal states reject.
   */
  async discard(archRoot: string, rawProposalId?: string): Promise<void> {
    if (rawProposalId === undefined || rawProposalId.trim().length === 0) {
      await this.overlay.cleanupProposal(archRoot)
      const prefix = `${resolve(archRoot)}::`
      for (const [stateKey, state] of this.states) {
        if (!stateKey.startsWith(prefix)) continue
        if (state !== 'archived' && state !== 'discarded') {
          this.states.set(stateKey, 'discarded')
        }
      }
      return
    }

    const proposalId = normalizeProposalId(rawProposalId)
    const stateKey = this.key(archRoot, proposalId)
    const tracked = this.states.get(stateKey)
    if (tracked === 'archived' || tracked === 'discarded') {
      throw new ProposalLifecycleError(
        `Proposal "${proposalId}" is already in terminal state "${tracked}".`,
      )
    }
    if (tracked === 'converging') {
      throw new ProposalLifecycleError(
        `Cannot discard proposal "${proposalId}" from state "converging".`,
      )
    }
    const persisted = await this.readPersistedRecord(archRoot, proposalId)
    if (persisted?.phase === 'converging') {
      throw new ProposalLifecycleError(
        `Cannot discard proposal "${proposalId}" from state "converging".`,
      )
    }
    if (tracked === undefined || tracked === 'approved') {
      let approved = tracked === 'approved'
      if (tracked === undefined) {
        try {
          approved = (await this.overlay.readMetadata(archRoot, proposalId)).status === 'approved'
        } catch {
          // Malformed/partially broken candidates remain explicitly cleanable.
        }
      }
      if (approved) {
        const baseline = persisted?.approvedFingerprint ?? this.approvedFingerprints.get(stateKey)
        if (baseline !== undefined) {
          try {
            const snapshot = await this.snapshotConvergence(archRoot, proposalId)
            if (snapshot.fingerprint !== baseline) {
              // Discard validation is read-only: a failed discard must not
              // advance the persisted or remembered phase to converging.
              throw new ProposalLifecycleError(
                `Cannot discard proposal "${proposalId}" from state "converging".`,
              )
            }
          } catch (err) {
            if (err instanceof ProposalLifecycleError) throw err
            // Snapshot failures must not block explicit candidate cleanup.
          }
        }
      }
    }

    await this.overlay.cleanupProposal(archRoot, proposalId)
    this.states.set(stateKey, 'discarded')
  }
}

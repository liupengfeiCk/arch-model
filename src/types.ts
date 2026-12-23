/**
 * Domain model for project architecture modeling (`.arch/`).
 * Mirrors `.arch/arch-model/domain.mmd`.
 * @module dsh-harness-arch-model-bundle/types
 */

import type { DiagramKind } from './dto/view.ts'

export const ARCH_DIR_NAME = '.arch'
export const EVOLVE_DIR_NAME = '.evolve'

export type {
  AddAnnotationInput,
  ArchAnnotation,
  ArchAnnotationKind,
  ArchAnnotationReply,
  ArchAnnotationStatus,
  ReplyAnnotationInput,
  ReviewWriteOperation,
  ReviewWritePayload,
} from './dto/review.ts'
export type {
  ArchComplexityLedger,
  ArchEdgeDecision,
  ArchEdgeVerdict,
  ArchEvolveStrategy,
  ArchProposalApproveResult,
  ArchProposalFileStatus,
  ArchProposalStatus,
  ArchProposalSummary,
} from './dto/proposal.ts'
export type {
  ArchGitFileStatus,
  ArchTree,
  Diagram,
  DiagramDiff,
  DiagramDiffLine,
  DiagramKind,
  DiagramNodeDiff,
  DiagramRemovedNode,
  TreeNode,
} from './dto/view.ts'
export type { LiveFramePayload, LiveFrameType } from './dto/stream.ts'

export type ArchLocationState = 'FOUND' | 'ABSENT' | 'AMBIGUOUS'

export interface ArchLocation {
  /** Outcome of auto-discovering the modeling target root under a workspace. */
  readonly state: ArchLocationState
  /**
   * Absolute path to the modeling target root.
   * - FOUND: the discovered `.arch/`
   * - ABSENT: the workspace-root `.arch/` where a new model is created
   * - AMBIGUOUS: null (no single root is chosen)
   */
  readonly archRoot: string | null
  /** Candidate `.arch/` roots found at the shallowest matching depth (used for diagnostics). */
  readonly candidates: readonly string[]
}

export type ArchModelChangeReason = 'changed'

export interface ArchModelChangeEvent {
  readonly rootDir: string
  readonly reason: ArchModelChangeReason
  readonly timestamp: number
}

export class ArchPathError extends Error {
  readonly code = 'ARCH_PATH_INVALID' as const
  constructor(message: string) {
    super(message)
    this.name = 'ArchPathError'
  }
}

export class ArchNotFoundError extends Error {
  readonly code = 'ARCH_NOT_FOUND' as const
  constructor(message: string) {
    super(message)
    this.name = 'ArchNotFoundError'
  }
}

export class ArchAmbiguityError extends Error {
  readonly code = 'ARCH_AMBIGUOUS' as const
  readonly candidates: readonly string[]
  constructor(message: string, candidates: readonly string[]) {
    super(message)
    this.name = 'ArchAmbiguityError'
    this.candidates = candidates
  }
}

export class ArchNoWorkspaceError extends Error {
  readonly code = 'ARCH_NO_WORKSPACE' as const
  constructor(message = 'Unable to resolve workspace root for this session.') {
    super(message)
    this.name = 'ArchNoWorkspaceError'
  }
}

/**
 * Infer logical diagram kind from its `.arch/`-relative filename.
 * Directories carry structure; filename expresses the view slice.
 */
export function inferDiagramKind(relativePath: string): DiagramKind {
  const base = relativePath.split('/').pop()?.toLowerCase() ?? ''
  const stem = base.endsWith('.mmd') ? base.slice(0, -4) : base
  if (stem === 'context' || stem === 'overview' || stem.startsWith('context-') || stem.startsWith('overview-')) {
    return 'OVERVIEW'
  }
  if (stem === 'domain' || stem.startsWith('domain-')) {
    return 'DOMAIN'
  }
  if (stem === 'class' || stem.startsWith('class-')) {
    return 'CLASS'
  }
  if (
    stem === 'dto'
    || stem.startsWith('dto-')
    || stem === 'schema'
    || stem.startsWith('schema-')
    || stem === 'er'
    || stem.startsWith('er-')
    || stem === 'data'
    || stem.startsWith('data-')
  ) {
    return 'DATA'
  }
  if (stem === 'flow' || stem.startsWith('flow-')) {
    return 'FLOW'
  }
  if (stem === 'seq' || stem === 'sequence' || stem.startsWith('seq-') || stem.startsWith('sequence-')) {
    return 'SEQUENCE'
  }
  if (stem === 'state' || stem.startsWith('state-')) {
    return 'STATE'
  }
  return 'OTHER'
}

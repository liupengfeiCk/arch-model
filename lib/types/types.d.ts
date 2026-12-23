/**
 * Domain model for project architecture modeling (`.arch/`).
 * Mirrors `.arch/arch-model/domain.mmd`.
 * @module dsh-harness-arch-model-bundle/types
 */
import type { DiagramKind } from './dto/view.ts';
export declare const ARCH_DIR_NAME = ".arch";
export declare const EVOLVE_DIR_NAME = ".evolve";
export type { AddAnnotationInput, ArchAnnotation, ArchAnnotationKind, ArchAnnotationReply, ArchAnnotationStatus, ReplyAnnotationInput, ReviewWriteOperation, ReviewWritePayload, } from './dto/review.ts';
export type { ArchComplexityLedger, ArchEdgeDecision, ArchEdgeVerdict, ArchEvolveStrategy, ArchProposalApproveResult, ArchProposalFileStatus, ArchProposalStatus, ArchProposalSummary, } from './dto/proposal.ts';
export type { ArchGitFileStatus, ArchTree, Diagram, DiagramDiff, DiagramDiffLine, DiagramKind, DiagramNodeDiff, DiagramRemovedNode, TreeNode, } from './dto/view.ts';
export type { LiveFramePayload, LiveFrameType } from './dto/stream.ts';
export type ArchLocationState = 'FOUND' | 'ABSENT' | 'AMBIGUOUS';
export interface ArchLocation {
    /** Outcome of auto-discovering the modeling target root under a workspace. */
    readonly state: ArchLocationState;
    /**
     * Absolute path to the modeling target root.
     * - FOUND: the discovered `.arch/`
     * - ABSENT: the workspace-root `.arch/` where a new model is created
     * - AMBIGUOUS: null (no single root is chosen)
     */
    readonly archRoot: string | null;
    /** Candidate `.arch/` roots found at the shallowest matching depth (used for diagnostics). */
    readonly candidates: readonly string[];
}
export type ArchModelChangeReason = 'changed';
export interface ArchModelChangeEvent {
    readonly rootDir: string;
    readonly reason: ArchModelChangeReason;
    readonly timestamp: number;
}
export declare class ArchPathError extends Error {
    readonly code: "ARCH_PATH_INVALID";
    constructor(message: string);
}
export declare class ArchNotFoundError extends Error {
    readonly code: "ARCH_NOT_FOUND";
    constructor(message: string);
}
export declare class ArchAmbiguityError extends Error {
    readonly code: "ARCH_AMBIGUOUS";
    readonly candidates: readonly string[];
    constructor(message: string, candidates: readonly string[]);
}
export declare class ArchNoWorkspaceError extends Error {
    readonly code: "ARCH_NO_WORKSPACE";
    constructor(message?: string);
}
/**
 * Infer logical diagram kind from its `.arch/`-relative filename.
 * Directories carry structure; filename expresses the view slice.
 */
export declare function inferDiagramKind(relativePath: string): DiagramKind;
//# sourceMappingURL=types.d.ts.map
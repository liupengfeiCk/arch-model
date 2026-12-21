/**
 * Domain model for project architecture modeling (`.arch/`).
 * Mirrors `.arch/arch-model/domain.mmd`.
 * @module dsh-harness-arch-model-bundle/types
 */
import type { ArchAnnotation } from './annotations.ts';
import type { ArchGitFileStatus, DiagramDiff } from './git-diff.ts';
export declare const ARCH_DIR_NAME = ".arch";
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
export type DiagramKind = 'OVERVIEW' | 'DOMAIN' | 'CLASS' | 'DATA' | 'FLOW' | 'SEQUENCE' | 'STATE' | 'OTHER';
export interface Diagram {
    /** Path relative to `.arch/` using POSIX `/` separators (e.g. `context.mmd`, `memory/team-memory/flow.mmd`). */
    readonly path: string;
    readonly kind: DiagramKind;
    readonly mermaid: string;
    readonly annotations: readonly ArchAnnotation[];
    /** Present when the workspace is a Git repository and this diagram's body differs from `HEAD` (or is newly added). */
    readonly diff?: DiagramDiff | undefined;
}
export interface TreeNode {
    readonly name: string;
    /** Path relative to `.arch/` using POSIX `/` separators. */
    readonly path: string;
    readonly type: 'DIR' | 'DIAGRAM';
    readonly kind?: DiagramKind;
    /** Count of `status=open` review annotations on this diagram (or recursively under this directory). */
    readonly openAnnotations?: number;
    /** Git working-tree body status (`added` | `modified`) on leaf `.mmd` nodes. */
    readonly gitStatus?: ArchGitFileStatus;
    /** Recursive count of changed (added/modified) `.mmd` files under a directory node. */
    readonly changedCount?: number;
    readonly children: readonly TreeNode[];
}
export interface ArchTree {
    readonly rootDir: string;
    readonly nodes: readonly TreeNode[];
    /** True when `.arch/` lives inside a Git repository. */
    readonly gitAvailable?: boolean;
    /** Total count of added/modified `.mmd` files in this tree. */
    readonly changedCount?: number;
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
/**
 * Infer logical diagram kind from its `.arch/`-relative filename.
 * Directories carry structure; filename expresses the view slice.
 */
export declare function inferDiagramKind(relativePath: string): DiagramKind;
//# sourceMappingURL=types.d.ts.map
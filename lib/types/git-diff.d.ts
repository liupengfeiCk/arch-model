/**
 * Git-driven architecture diff engine for `.arch/*.mmd`.
 *
 * Computes:
 * 1. File-level git status (`added` | `modified`) under `.arch/` against `HEAD`
 *    (strictly comparing Mermaid diagram body with `%% @review`/`%% @reply` stripped,
 *    so leaving review comments never falsely marks an unchanged diagram as modified!).
 * 2. Structural Mermaid entity diff (`added` / `modified` with before→after labels / `removed`)
 *    across `flowchart`, `classDiagram`, `stateDiagram-v2`, and `sequenceDiagram`.
 * 3. Lightweight unified line diff for the UI's `Diff` view mode.
 *
 * Zero external dependencies; degrades silently when the workspace is not a Git repository.
 * @module dsh-harness-arch-model-bundle/git-diff
 */
export type ArchGitFileStatus = 'added' | 'modified';
export interface DiagramNodeDiff {
    readonly id: string;
    readonly status: 'added' | 'modified';
    readonly beforeLabel?: string | undefined;
    readonly afterLabel?: string | undefined;
}
export interface DiagramRemovedNode {
    readonly id: string;
    readonly label: string;
}
export interface DiagramDiffLine {
    readonly type: 'context' | 'add' | 'del';
    readonly text: string;
    readonly oldLine?: number | undefined;
    readonly newLine?: number | undefined;
}
export interface DiagramDiff {
    readonly fileStatus: 'added' | 'modified' | 'unchanged';
    readonly baseRef: string;
    readonly nodes: readonly DiagramNodeDiff[];
    readonly removedNodes: readonly DiagramRemovedNode[];
    readonly lines: readonly DiagramDiffLine[];
    readonly addedLines: number;
    readonly removedLines: number;
}
export interface ArchGitContext {
    readonly available: boolean;
    readonly repoRoot: string | null;
    /** POSIX path from git repo root to `.arch` (e.g. `.arch` or `dsh-harness/.arch`). */
    readonly archGitPrefix: string | null;
}
export declare function resolveArchGitContext(archRoot: string): Promise<ArchGitContext>;
/**
 * Read a `.mmd` file's content at `HEAD` (returns `null` if untracked, newly added, or not in Git).
 */
export declare function readHeadDiagram(gitCtx: ArchGitContext, relativePath: string): Promise<string | null>;
/**
 * Discover `.arch/`-relative `.mmd` files that are untracked (`added`) or dirty vs `HEAD` (`modified`).
 * Returns raw porcelain status before comment-stripping reconciliation.
 */
export declare function listRawGitChangedDiagrams(gitCtx: ArchGitContext): Promise<Map<string, ArchGitFileStatus>>;
interface EntitySnapshot {
    readonly id: string;
    readonly label: string;
    readonly signature: string;
}
export declare function extractMermaidEntities(mermaid: string): Map<string, EntitySnapshot>;
export declare function computeLineDiff(baseText: string, currentText: string): {
    readonly lines: readonly DiagramDiffLine[];
    readonly addedLines: number;
    readonly removedLines: number;
};
/**
 * Compute structural + line-level diff between `baseMermaid` (e.g. `HEAD`, or `null` for brand-new files)
 * and `currentMermaid`, ignoring `%% @review` / `%% @reply` comments.
 */
export declare function computeDiagramDiff(baseMermaid: string | null, currentMermaid: string, baseRef?: string): DiagramDiff;
export {};
//# sourceMappingURL=git-diff.d.ts.map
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
import type { ArchGitFileStatus } from './git-diff.ts';
import { ProposalOverlay } from './proposal-overlay.ts';
import { type ReviewReadPort } from './review-ledger.ts';
import { type ArchProposalFileStatus, type ArchTree, type Diagram, type TreeNode } from './types.ts';
import { type WorkspaceStore, type WorkspaceTarget } from './workspace-store.ts';
export type { ReviewReadPort } from './review-ledger.ts';
export interface ViewQueryOperations {
    getTree(target: WorkspaceTarget, proposalId?: string, signal?: AbortSignal): Promise<ArchTree>;
    readDiagram(target: WorkspaceTarget, relativePath: string, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
}
/**
 * Build a deterministic, directory-first sorted `TreeNode[]` hierarchy from a
 * flat list of `.arch/`-relative POSIX `.mmd` paths.
 */
export declare function buildArchTreeNodes(relativeFiles: readonly string[], openCounts?: ReadonlyMap<string, number>, gitStatuses?: ReadonlyMap<string, ArchGitFileStatus>, proposalStatuses?: ReadonlyMap<string, ArchProposalFileStatus>): readonly TreeNode[];
/**
 * View query deep module. It only reads formal diagrams, candidate overlays,
 * review annotations and baseline diffs; it never writes diagrams or metadata.
 */
export declare class ViewQuery {
    private readonly store;
    private readonly overlay;
    private readonly review;
    constructor(store: WorkspaceStore, overlay?: ProposalOverlay, review?: ReviewReadPort);
    private resolveWorkspaceRoot;
    private collectOpenCounts;
    private buildFormalDiagram;
    /**
     * Project the tree for the selected revision. A missing modeling root is an
     * empty non-error tree; root/path/read failures propagate to the boundary.
     */
    getTree(target: string | WorkspaceTarget, proposalId?: string, signal?: AbortSignal): Promise<ArchTree>;
    /**
     * Project one effective diagram for the selected revision, including parsed
     * annotation threads, baseline/candidate diff and candidate fallback flags.
     */
    readDiagram(target: string | WorkspaceTarget, relativePath: string, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
}
//# sourceMappingURL=view-query.d.ts.map
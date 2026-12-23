/**
 * Workspace storage deep module for project architecture modeling (`.arch/`).
 * It owns workspace/session root resolution, modeling-root discovery, formal
 * diagram path containment, formal read/overwrite, shared filesystem watching,
 * and Git baseline comparison. Internal root/path/store/diff parts stay behind
 * this narrow boundary.
 * Mirrors `WorkspaceStore` in `.arch/arch-model/impl/protocol/class-boundary.mmd`.
 * @module dsh-harness-arch-model-bundle/workspace-store
 */
import type { Context } from '@deepseek-ai/cordis';
import { type ArchGitFileStatus, type DiagramDiff } from './git-diff.ts';
import { type ArchFileStore, type ArchLocator, type ArchModelStore } from './store.ts';
import { type ArchLocation, type ArchModelChangeEvent } from './types.ts';
export type ArchModelListener = (event: ArchModelChangeEvent) => void;
export type ArchStoreFactory = () => ArchModelStore;
export type ArchLocatorFactory = () => ArchLocator;
export interface WorkspaceTarget {
    readonly workspaceRoot?: string | undefined;
    readonly sessionId?: string | undefined;
}
export interface ResolvedDiagramRoot {
    readonly archRoot: string;
    readonly cleanPath: string;
}
export interface ResolvedTreeRoot {
    readonly rootDir: string;
    readonly location: ArchLocation;
}
export interface TreeBaselineInspection {
    readonly baselineAvailable: boolean;
    readonly statuses: ReadonlyMap<string, ArchGitFileStatus>;
}
export interface WorkspaceStoreOptions {
    readonly storeFactory?: ArchStoreFactory;
    readonly locatorFactory?: ArchLocatorFactory;
}
/**
 * Single workspace storage boundary. Callers only see root resolution, formal
 * diagram reads/overwrites, shared watch subscriptions and baseline diffs;
 * root locator, path guard, formal filesystem store and Git diff internals stay
 * private to this module.
 */
export declare class WorkspaceStore implements ArchFileStore {
    private readonly ctx;
    private readonly store;
    private readonly locator;
    private readonly watchers;
    constructor(ctx: Context | undefined, options?: WorkspaceStoreOptions);
    /** Resolve target workspace or session to its unique workspace root. */
    resolveWorkspaceRoot(target: WorkspaceTarget, signal?: AbortSignal): Promise<string | undefined>;
    /** Resolve the tree root; absent roots fall back to the default workspace `.arch/`. */
    resolveTreeRoot(workspaceRoot: string): Promise<ResolvedTreeRoot>;
    /** Validate the caller path first, then resolve the existing modeling root. */
    resolveExistingDiagram(workspaceRoot: string, relativePath: string): Promise<ResolvedDiagramRoot>;
    listFiles(rootDir: string): Promise<readonly string[]>;
    read(rootDir: string, relativePath: string): Promise<string>;
    writeExisting(rootDir: string, relativePath: string, content: string): Promise<void>;
    /**
     * Subscribe to shared workspace changes. Multiple subscribers share one
     * underlying watcher; listener failures are isolated and removing the last
     * subscriber releases the watcher.
     */
    watch(workspaceRoot: string, listener: ArchModelListener): () => void;
    /** Compare current diagram contents with the Git HEAD baseline without counting review comment changes. */
    inspectTreeChanges(rootDir: string, contents: ReadonlyMap<string, string>): Promise<TreeBaselineInspection>;
    /** Compute one diagram's baseline diff; unavailable baseline or unchanged bodies produce no diff. */
    diffDiagram(archRoot: string, cleanPath: string, mermaid: string): Promise<DiagramDiff | undefined>;
    /** Release every shared watcher owned by this store. */
    dispose(): void;
}
//# sourceMappingURL=workspace-store.d.ts.map
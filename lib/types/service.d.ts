/**
 * Core application service for project architecture modeling (`.arch/`).
 * Mirrors `ArchModelService` and `ArchLocator` in `.arch/arch-model/class.mmd` & `.arch/arch-model/domain.mmd`.
 * @module dsh-harness-arch-model-bundle/service
 */
import { Service, type Context } from '@deepseek-ai/cordis';
import { type AddAnnotationInput, type ArchAnnotationStatus, type ReplyAnnotationInput } from './annotations.ts';
import { type ArchGitFileStatus } from './git-diff.ts';
import { type ArchLocator, type ArchModelStore } from './store.ts';
import { type ArchLocation, type ArchModelChangeEvent, type ArchTree, type Diagram, type TreeNode } from './types.ts';
export type ArchModelListener = (event: ArchModelChangeEvent) => void;
export type ArchStoreFactory = () => ArchModelStore;
export type ArchLocatorFactory = () => ArchLocator;
export interface ResolvedDiagramRoot {
    readonly archRoot: string;
    readonly cleanPath: string;
}
export type AnnotationMutation = {
    readonly operation: 'add';
    readonly input: AddAnnotationInput;
} | {
    readonly operation: 'reply';
    readonly annotationId: string;
    readonly input: ReplyAnnotationInput;
} | {
    readonly operation: 'set-status';
    readonly annotationId: string;
    readonly status: ArchAnnotationStatus;
} | {
    readonly operation: 'delete';
    readonly annotationId: string;
} | {
    readonly operation: 'clear-resolved';
};
/**
 * Build a deterministic, directory-first sorted `TreeNode[]` hierarchy from a
 * flat list of `.arch/`-relative POSIX `.mmd` paths.
 */
export declare function buildArchTreeNodes(relativeFiles: readonly string[], openCounts?: ReadonlyMap<string, number>, gitStatuses?: ReadonlyMap<string, ArchGitFileStatus>): readonly TreeNode[];
declare module '@deepseek-ai/cordis' {
    interface Context {
        archModel: ArchModelService;
    }
}
/**
 * Shared modeling-root resolution for diagram reads, annotation writebacks and
 * tree reads. Path syntax is validated before locating the root; ambiguity and
 * missing roots are classified here once while tree reads keep their empty-tree
 * outcome for an absent root.
 */
export declare class DiagramRootResolver {
    private readonly locator;
    constructor(locator: ArchLocator);
    locate(workspaceRoot: string): Promise<ArchLocation>;
    resolveTreeRoot(workspaceRoot: string): Promise<{
        readonly rootDir: string;
        readonly location: ArchLocation;
    }>;
    resolveExisting(workspaceRoot: string, relativePath: string): Promise<ResolvedDiagramRoot>;
}
/**
 * Unified annotation writeback pipeline shared by all five annotation
 * operations. It resolves the existing diagram root once, reads the current
 * diagram, applies the ledger diff for the operation, overwrites the existing
 * file only when the content changed, and builds the latest diagram result.
 */
export declare class AnnotationMutationPipeline {
    private readonly store;
    private readonly rootResolver;
    private readonly buildDiagram;
    constructor(store: ArchModelStore, rootResolver: DiagramRootResolver, buildDiagram: (archRoot: string, cleanPath: string, mermaid: string) => Promise<Diagram>);
    apply(workspaceRoot: string, relativePath: string, mutation: AnnotationMutation): Promise<Diagram>;
}
export declare class ArchModelService extends Service {
    private readonly store;
    private readonly locator;
    private readonly rootResolver;
    private readonly annotationPipeline;
    private readonly watchers;
    constructor(ctx: Context, options?: {
        storeFactory?: ArchStoreFactory;
        locatorFactory?: ArchLocatorFactory;
    });
    protected [Service.init](): void;
    /**
     * Read the full `.arch/` directory tree for a workspace, using its auto-discovered target root.
     * When no `.arch/` exists yet, returns an empty tree rooted at the workspace-root `.arch/`.
     */
    getTree(workspaceRoot: string): Promise<ArchTree>;
    private buildDiagramWithDiff;
    /**
     * Read one `.mmd` diagram under the auto-discovered `.arch/` with strict containment checks.
     */
    readDiagram(workspaceRoot: string, relativePath: string): Promise<Diagram>;
    /** Append one `%% @review` annotation line to an existing `.mmd` diagram without altering diagram body. */
    addAnnotation(workspaceRoot: string, relativePath: string, input: AddAnnotationInput): Promise<Diagram>;
    /** Append a threaded `%% @reply` line under an existing `%% @review` annotation. */
    replyAnnotation(workspaceRoot: string, relativePath: string, annotationId: string, input: ReplyAnnotationInput): Promise<Diagram>;
    /** Update `status` (`open` | `resolved`) on a single `%% @review` line in-place. */
    setAnnotationStatus(workspaceRoot: string, relativePath: string, annotationId: string, status: ArchAnnotationStatus): Promise<Diagram>;
    /** Delete one `%% @review` annotation line (and all its replies) from an existing `.mmd` diagram. */
    deleteAnnotation(workspaceRoot: string, relativePath: string, annotationId: string): Promise<Diagram>;
    /** Remove all `status=resolved` `%% @review` lines (and their replies) from an existing `.mmd` diagram. */
    clearResolvedAnnotations(workspaceRoot: string, relativePath: string): Promise<Diagram>;
    /**
     * Subscribe to real-time `.arch/` filesystem changes for a workspace.
     * Multiple subscribers on the same workspace share a single underlying watcher.
     */
    subscribe(workspaceRoot: string, listener: ArchModelListener): () => void;
}
/**
 * Resolve the workspace root directory for a live or persisted DSH Session,
 * matching official `workspaceFiles` resolution order.
 */
export declare function resolveSessionWorkspaceRoot(ctx: Context, sessionId: string, signal?: AbortSignal): Promise<string | undefined>;
//# sourceMappingURL=service.d.ts.map
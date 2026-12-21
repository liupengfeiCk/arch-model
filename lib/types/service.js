/**
 * Core application service for project architecture modeling (`.arch/`).
 * Mirrors `ArchModelService` and `ArchLocator` in `.arch/arch-model/class.mmd` & `.arch/arch-model/domain.mmd`.
 * @module dsh-harness-arch-model-bundle/service
 */
import { join, resolve } from 'node:path';
import { Service } from '@deepseek-ai/cordis';
import { appendAnnotationToMermaid, appendReplyToMermaid, clearResolvedAnnotationsFromMermaid, countOpenAnnotations, deleteAnnotationFromMermaid, parseAnnotations, setAnnotationStatusInMermaid, stripAnnotationLines, } from "./annotations.js";
import { computeDiagramDiff, listRawGitChangedDiagrams, readHeadDiagram, resolveArchGitContext, } from "./git-diff.js";
import { FsArchLocator, FsArchModelStore, normalizeArchRelativePath, } from "./store.js";
import { ARCH_DIR_NAME, ArchAmbiguityError, ArchNotFoundError, inferDiagramKind, } from "./types.js";
/**
 * Build a deterministic, directory-first sorted `TreeNode[]` hierarchy from a
 * flat list of `.arch/`-relative POSIX `.mmd` paths.
 */
export function buildArchTreeNodes(relativeFiles, openCounts, gitStatuses) {
    const root = {
        name: '',
        path: '',
        dirs: new Map(),
        files: [],
    };
    for (const relPath of relativeFiles) {
        const parts = relPath.split('/').filter(Boolean);
        if (parts.length === 0)
            continue;
        let cursor = root;
        for (let i = 0; i < parts.length - 1; i += 1) {
            const segment = parts[i];
            const nextPath = cursor.path === '' ? segment : `${cursor.path}/${segment}`;
            let child = cursor.dirs.get(segment);
            if (child === undefined) {
                child = { name: segment, path: nextPath, dirs: new Map(), files: [] };
                cursor.dirs.set(segment, child);
            }
            cursor = child;
        }
        const fileName = parts[parts.length - 1];
        const open = openCounts?.get(relPath) ?? 0;
        const gitStatus = gitStatuses?.get(relPath);
        cursor.files.push({
            name: fileName,
            path: relPath,
            type: 'DIAGRAM',
            kind: inferDiagramKind(relPath),
            ...(open > 0 ? { openAnnotations: open } : {}),
            ...(gitStatus !== undefined ? { gitStatus } : {}),
            children: [],
        });
    }
    const freeze = (dir) => {
        const dirNodes = Array.from(dir.dirs.values())
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((sub) => {
            const children = freeze(sub);
            const totalOpen = children.reduce((sum, item) => sum + (item.openAnnotations ?? 0), 0);
            const totalChanged = children.reduce((sum, item) => sum + (item.type === 'DIR' ? (item.changedCount ?? 0) : (item.gitStatus !== undefined ? 1 : 0)), 0);
            return {
                name: sub.name,
                path: sub.path,
                type: 'DIR',
                ...(totalOpen > 0 ? { openAnnotations: totalOpen } : {}),
                ...(totalChanged > 0 ? { changedCount: totalChanged } : {}),
                children,
            };
        });
        const fileNodes = [...dir.files].sort((a, b) => a.name.localeCompare(b.name));
        return [...dirNodes, ...fileNodes];
    };
    return freeze(root);
}
function ambiguityError(location) {
    return new ArchAmbiguityError(`Multiple ${ARCH_DIR_NAME}/ directories found at the same shallowest depth: `
        + `${location.candidates.join(', ')}. Keep a single ${ARCH_DIR_NAME}/ in the workspace or remove the duplicates.`, location.candidates);
}
/**
 * Shared modeling-root resolution for diagram reads, annotation writebacks and
 * tree reads. Path syntax is validated before locating the root; ambiguity and
 * missing roots are classified here once while tree reads keep their empty-tree
 * outcome for an absent root.
 */
export class DiagramRootResolver {
    locator;
    constructor(locator) {
        this.locator = locator;
    }
    async locate(workspaceRoot) {
        return await this.locator.locate(workspaceRoot);
    }
    async resolveTreeRoot(workspaceRoot) {
        const location = await this.locate(workspaceRoot);
        if (location.state === 'AMBIGUOUS')
            throw ambiguityError(location);
        const rootDir = location.archRoot ?? join(resolve(workspaceRoot), ARCH_DIR_NAME);
        return { rootDir, location };
    }
    async resolveExisting(workspaceRoot, relativePath) {
        const cleanPath = normalizeArchRelativePath(relativePath);
        const location = await this.locate(workspaceRoot);
        if (location.state === 'AMBIGUOUS')
            throw ambiguityError(location);
        if (location.state === 'ABSENT' || location.archRoot === null) {
            throw new ArchNotFoundError(`Diagram not found (no ${ARCH_DIR_NAME}/ directory in workspace): ${cleanPath}`);
        }
        return { archRoot: location.archRoot, cleanPath };
    }
}
function applyAnnotationLedgerMutation(current, mutation) {
    switch (mutation.operation) {
        case 'add': {
            const { mermaid } = appendAnnotationToMermaid(current, mutation.input);
            return { mermaid, changed: mermaid !== current };
        }
        case 'reply': {
            const { mermaid, found } = appendReplyToMermaid(current, mutation.annotationId, mutation.input);
            return { mermaid, changed: found && mermaid !== current };
        }
        case 'set-status': {
            const { mermaid, found } = setAnnotationStatusInMermaid(current, mutation.annotationId, mutation.status);
            return { mermaid, changed: found && mermaid !== current };
        }
        case 'delete': {
            const { mermaid, found } = deleteAnnotationFromMermaid(current, mutation.annotationId);
            return { mermaid, changed: found && mermaid !== current };
        }
        case 'clear-resolved': {
            const { mermaid, removedCount } = clearResolvedAnnotationsFromMermaid(current);
            return { mermaid, changed: removedCount > 0 && mermaid !== current };
        }
    }
}
/**
 * Unified annotation writeback pipeline shared by all five annotation
 * operations. It resolves the existing diagram root once, reads the current
 * diagram, applies the ledger diff for the operation, overwrites the existing
 * file only when the content changed, and builds the latest diagram result.
 */
export class AnnotationMutationPipeline {
    store;
    rootResolver;
    buildDiagram;
    constructor(store, rootResolver, buildDiagram) {
        this.store = store;
        this.rootResolver = rootResolver;
        this.buildDiagram = buildDiagram;
    }
    async apply(workspaceRoot, relativePath, mutation) {
        const { archRoot, cleanPath } = await this.rootResolver.resolveExisting(workspaceRoot, relativePath);
        const current = await this.store.read(archRoot, cleanPath);
        const { mermaid, changed } = applyAnnotationLedgerMutation(current, mutation);
        if (changed) {
            await this.store.writeExisting(archRoot, cleanPath, mermaid);
        }
        return await this.buildDiagram(archRoot, cleanPath, mermaid);
    }
}
export class ArchModelService extends Service {
    store;
    locator;
    rootResolver;
    annotationPipeline;
    watchers = new Map();
    constructor(ctx, options) {
        super(ctx, 'archModel');
        this.store = (options?.storeFactory ?? (() => new FsArchModelStore()))();
        this.locator = (options?.locatorFactory ?? (() => new FsArchLocator()))();
        this.rootResolver = new DiagramRootResolver(this.locator);
        this.annotationPipeline = new AnnotationMutationPipeline(this.store, this.rootResolver, (archRoot, cleanPath, mermaid) => this.buildDiagramWithDiff(archRoot, cleanPath, mermaid));
    }
    [Service.init]() {
        this.ctx.effect(() => () => {
            for (const entry of this.watchers.values()) {
                entry.stopWatch();
            }
            this.watchers.clear();
        });
    }
    /**
     * Read the full `.arch/` directory tree for a workspace, using its auto-discovered target root.
     * When no `.arch/` exists yet, returns an empty tree rooted at the workspace-root `.arch/`.
     */
    async getTree(workspaceRoot) {
        const { rootDir, location } = await this.rootResolver.resolveTreeRoot(workspaceRoot);
        if (location.state === 'ABSENT') {
            return { rootDir, nodes: [] };
        }
        const [files, gitCtx] = await Promise.all([
            this.store.listFiles(rootDir),
            resolveArchGitContext(rootDir),
        ]);
        const rawGitStatuses = gitCtx.available
            ? await listRawGitChangedDiagrams(gitCtx)
            : new Map();
        const openCounts = new Map();
        const verifiedGitStatuses = new Map();
        await Promise.all(files.map(async (relPath) => {
            try {
                const content = await this.store.read(rootDir, relPath);
                const count = countOpenAnnotations(content);
                if (count > 0)
                    openCounts.set(relPath, count);
                const rawStatus = rawGitStatuses.get(relPath);
                if (rawStatus === 'added') {
                    verifiedGitStatuses.set(relPath, 'added');
                }
                else if (rawStatus === 'modified') {
                    // Only mark as modified when the Mermaid body itself changed (not merely %% @review / %% @reply comments).
                    const headContent = await readHeadDiagram(gitCtx, relPath);
                    if (headContent === null) {
                        verifiedGitStatuses.set(relPath, 'added');
                    }
                    else if (stripAnnotationLines(headContent) !== stripAnnotationLines(content)) {
                        verifiedGitStatuses.set(relPath, 'modified');
                    }
                }
            }
            catch {
                // Ignore transient read errors while listing.
            }
        }));
        const changedCount = verifiedGitStatuses.size;
        return {
            rootDir,
            nodes: buildArchTreeNodes(files, openCounts, verifiedGitStatuses),
            ...(gitCtx.available ? { gitAvailable: true } : {}),
            ...(changedCount > 0 ? { changedCount } : {}),
        };
    }
    async buildDiagramWithDiff(archRoot, cleanPath, mermaid) {
        let diff;
        const gitCtx = await resolveArchGitContext(archRoot);
        if (gitCtx.available) {
            const rawStatuses = await listRawGitChangedDiagrams(gitCtx);
            const rawStatus = rawStatuses.get(cleanPath);
            if (rawStatus !== undefined) {
                const headContent = rawStatus === 'added' ? null : await readHeadDiagram(gitCtx, cleanPath);
                const computed = computeDiagramDiff(headContent, mermaid, 'HEAD');
                if (computed.fileStatus !== 'unchanged') {
                    diff = computed;
                }
            }
        }
        return {
            path: cleanPath,
            kind: inferDiagramKind(cleanPath),
            mermaid,
            annotations: parseAnnotations(mermaid),
            ...(diff !== undefined ? { diff } : {}),
        };
    }
    /**
     * Read one `.mmd` diagram under the auto-discovered `.arch/` with strict containment checks.
     */
    async readDiagram(workspaceRoot, relativePath) {
        const { archRoot, cleanPath } = await this.rootResolver.resolveExisting(workspaceRoot, relativePath);
        const mermaid = await this.store.read(archRoot, cleanPath);
        return await this.buildDiagramWithDiff(archRoot, cleanPath, mermaid);
    }
    /** Append one `%% @review` annotation line to an existing `.mmd` diagram without altering diagram body. */
    async addAnnotation(workspaceRoot, relativePath, input) {
        return await this.annotationPipeline.apply(workspaceRoot, relativePath, { operation: 'add', input });
    }
    /** Append a threaded `%% @reply` line under an existing `%% @review` annotation. */
    async replyAnnotation(workspaceRoot, relativePath, annotationId, input) {
        return await this.annotationPipeline.apply(workspaceRoot, relativePath, {
            operation: 'reply',
            annotationId,
            input,
        });
    }
    /** Update `status` (`open` | `resolved`) on a single `%% @review` line in-place. */
    async setAnnotationStatus(workspaceRoot, relativePath, annotationId, status) {
        return await this.annotationPipeline.apply(workspaceRoot, relativePath, {
            operation: 'set-status',
            annotationId,
            status,
        });
    }
    /** Delete one `%% @review` annotation line (and all its replies) from an existing `.mmd` diagram. */
    async deleteAnnotation(workspaceRoot, relativePath, annotationId) {
        return await this.annotationPipeline.apply(workspaceRoot, relativePath, {
            operation: 'delete',
            annotationId,
        });
    }
    /** Remove all `status=resolved` `%% @review` lines (and their replies) from an existing `.mmd` diagram. */
    async clearResolvedAnnotations(workspaceRoot, relativePath) {
        return await this.annotationPipeline.apply(workspaceRoot, relativePath, { operation: 'clear-resolved' });
    }
    /**
     * Subscribe to real-time `.arch/` filesystem changes for a workspace.
     * Multiple subscribers on the same workspace share a single underlying watcher.
     */
    subscribe(workspaceRoot, listener) {
        const key = resolve(workspaceRoot);
        let entry = this.watchers.get(key);
        if (entry === undefined) {
            const listeners = new Set();
            const notify = (location) => {
                const event = {
                    rootDir: location.archRoot ?? join(key, ARCH_DIR_NAME),
                    reason: 'changed',
                    timestamp: Date.now(),
                };
                for (const cb of [...listeners]) {
                    try {
                        cb(event);
                    }
                    catch {
                        // Isolate listener errors from other subscribers.
                    }
                }
            };
            const stopWatch = this.store.watch(key, () => {
                void this.locator.locate(key)
                    .then(location => notify(location))
                    .catch(() => notify({ state: 'ABSENT', archRoot: join(key, ARCH_DIR_NAME), candidates: [] }));
            });
            entry = { listeners, stopWatch };
            this.watchers.set(key, entry);
        }
        entry.listeners.add(listener);
        let active = true;
        return () => {
            if (!active)
                return;
            active = false;
            const current = this.watchers.get(key);
            if (current === undefined)
                return;
            current.listeners.delete(listener);
            if (current.listeners.size === 0) {
                current.stopWatch();
                this.watchers.delete(key);
            }
        };
    }
}
/**
 * Resolve the workspace root directory for a live or persisted DSH Session,
 * matching official `workspaceFiles` resolution order.
 */
export async function resolveSessionWorkspaceRoot(ctx, sessionId, signal) {
    const sid = sessionId;
    const live = ctx.get('sessions')?.get(sid);
    if (live !== undefined) {
        const wd = ctx.get('workingDirectory');
        if (wd !== undefined)
            return wd.get(live);
        const sandbox = ctx.get('sandboxPolicy');
        if (sandbox !== undefined)
            return sandbox.resolve({ session: live }).workspaceRoot;
        return live.header.cwd;
    }
    const stored = await ctx.get('sessionPersistence')?.stat(sid, signal === undefined ? undefined : { signal });
    if (stored !== undefined) {
        const cached = ctx.get('sessionProjections')
            ?.getProjectionsFromCache(stored.header, ['workingDirectory'])
            ?.values.workingDirectory;
        if (typeof cached === 'string' && cached.length > 0)
            return cached;
        if (typeof stored.header.cwd === 'string' && stored.header.cwd.length > 0)
            return stored.header.cwd;
    }
    return ctx.get('sandboxPolicy')?.workspaceRoot ?? ctx.get('workingDirectory')?.defaultDirectory;
}
//# sourceMappingURL=service.js.map
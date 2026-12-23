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
import { ProposalOverlay } from "./proposal-overlay.js";
import { ReviewLedger } from "./review-ledger.js";
import { ArchNoWorkspaceError, inferDiagramKind, } from "./types.js";
/**
 * Build a deterministic, directory-first sorted `TreeNode[]` hierarchy from a
 * flat list of `.arch/`-relative POSIX `.mmd` paths.
 */
export function buildArchTreeNodes(relativeFiles, openCounts, gitStatuses, proposalStatuses) {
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
        const proposalStatus = proposalStatuses?.get(relPath);
        cursor.files.push({
            name: fileName,
            path: relPath,
            type: 'DIAGRAM',
            kind: inferDiagramKind(relPath),
            ...(open > 0 ? { openAnnotations: open } : {}),
            ...(gitStatus !== undefined ? { gitStatus } : {}),
            ...(proposalStatus !== undefined ? { proposalStatus } : {}),
            children: [],
        });
    }
    const freeze = (dir) => {
        const dirNodes = Array.from(dir.dirs.values())
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((sub) => {
            const children = freeze(sub);
            const totalOpen = children.reduce((sum, item) => sum + (item.openAnnotations ?? 0), 0);
            const totalChanged = children.reduce((sum, item) => sum + (item.type === 'DIR'
                ? (item.changedCount ?? 0)
                : (item.gitStatus !== undefined || item.proposalStatus !== undefined ? 1 : 0)), 0);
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
/**
 * View query deep module. It only reads formal diagrams, candidate overlays,
 * review annotations and baseline diffs; it never writes diagrams or metadata.
 */
export class ViewQuery {
    store;
    overlay;
    review;
    constructor(store, overlay = new ProposalOverlay(store), review) {
        this.store = store;
        this.overlay = overlay;
        this.review = review ?? new ReviewLedger(store, overlay);
    }
    async resolveWorkspaceRoot(target, signal) {
        if (typeof target === 'string')
            return target;
        const workspaceRoot = await this.store.resolveWorkspaceRoot(target, signal);
        if (workspaceRoot === undefined)
            throw new ArchNoWorkspaceError();
        return workspaceRoot;
    }
    collectOpenCounts(contents) {
        const openCounts = new Map();
        for (const [relPath, content] of contents) {
            const count = this.review.countOpen(content);
            if (count > 0)
                openCounts.set(relPath, count);
        }
        return openCounts;
    }
    async buildFormalDiagram(archRoot, cleanPath, mermaid) {
        const diff = await this.store.diffDiagram(archRoot, cleanPath, mermaid);
        return {
            path: cleanPath,
            kind: inferDiagramKind(cleanPath),
            mermaid,
            annotations: this.review.readAnnotations(mermaid),
            ...(diff !== undefined ? { diff } : {}),
        };
    }
    /**
     * Project the tree for the selected revision. A missing modeling root is an
     * empty non-error tree; root/path/read failures propagate to the boundary.
     */
    async getTree(target, proposalId, signal) {
        const workspaceRoot = await this.resolveWorkspaceRoot(target, signal);
        const { rootDir, location } = await this.store.resolveTreeRoot(workspaceRoot);
        const rootMissing = location.state === 'ABSENT';
        const files = rootMissing ? [] : await this.store.listFiles(rootDir);
        const proposals = await this.overlay.listProposals(rootDir, files);
        let fallbackFlags = {};
        let selectedProposalId;
        const normalizedProposalId = proposalId?.trim();
        if (normalizedProposalId !== undefined && normalizedProposalId.length > 0) {
            const selection = await this.overlay.readTreeState(rootDir, normalizedProposalId, files);
            if (selection.selected === 'candidate') {
                selectedProposalId = selection.proposalId ?? normalizedProposalId;
                if (rootMissing) {
                    return {
                        rootDir,
                        nodes: [],
                        proposalId: selectedProposalId,
                        ...(proposals.length > 0 ? { proposals } : {}),
                    };
                }
                const openCounts = this.collectOpenCounts(selection.contents ?? new Map());
                const baseline = await this.store.inspectTreeChanges(rootDir, new Map());
                const statuses = selection.statuses ?? new Map();
                return {
                    rootDir,
                    nodes: buildArchTreeNodes(selection.files ?? files, openCounts, undefined, statuses),
                    ...(baseline.baselineAvailable ? { gitAvailable: true } : {}),
                    ...(statuses.size > 0 ? { changedCount: statuses.size } : {}),
                    proposalId: selectedProposalId,
                    ...(proposals.length > 0 ? { proposals } : {}),
                };
            }
            if (selection.candidateInvalid)
                fallbackFlags = { candidateInvalid: true };
            else if (selection.candidateCleared)
                fallbackFlags = { candidateCleared: true };
        }
        if (rootMissing) {
            return {
                rootDir,
                nodes: [],
                ...(proposals.length > 0 ? { proposals } : {}),
                ...fallbackFlags,
            };
        }
        const contents = new Map();
        await Promise.all(files.map(async (relPath) => {
            contents.set(relPath, await this.store.read(rootDir, relPath));
        }));
        const openCounts = this.collectOpenCounts(contents);
        const baseline = await this.store.inspectTreeChanges(rootDir, contents);
        const changedCount = baseline.statuses.size;
        return {
            rootDir,
            nodes: buildArchTreeNodes(files, openCounts, baseline.statuses),
            ...(baseline.baselineAvailable ? { gitAvailable: true } : {}),
            ...(changedCount > 0 ? { changedCount } : {}),
            ...(proposals.length > 0 ? { proposals } : {}),
            ...fallbackFlags,
        };
    }
    /**
     * Project one effective diagram for the selected revision, including parsed
     * annotation threads, baseline/candidate diff and candidate fallback flags.
     */
    async readDiagram(target, relativePath, proposalId, signal) {
        const workspaceRoot = await this.resolveWorkspaceRoot(target, signal);
        const { archRoot, cleanPath } = await this.store.resolveExistingDiagram(workspaceRoot, relativePath);
        if (proposalId !== undefined && proposalId.trim().length > 0) {
            const selection = await this.overlay.readDiagram(archRoot, proposalId, cleanPath);
            if (selection.selected === 'formal') {
                const diagram = await this.buildFormalDiagram(archRoot, cleanPath, selection.mermaid);
                return {
                    ...diagram,
                    ...(selection.candidateInvalid ? { candidateInvalid: true } : {}),
                    ...(selection.candidateCleared ? { candidateCleared: true } : {}),
                };
            }
            return {
                path: cleanPath,
                kind: inferDiagramKind(cleanPath),
                mermaid: selection.mermaid,
                annotations: this.review.readAnnotations(selection.mermaid),
                proposalId: selection.proposalId,
                proposalStatus: selection.proposalStatus,
                ...(selection.diff !== undefined ? { diff: selection.diff } : {}),
            };
        }
        const mermaid = await this.store.read(archRoot, cleanPath);
        return await this.buildFormalDiagram(archRoot, cleanPath, mermaid);
    }
}
//# sourceMappingURL=view-query.js.map
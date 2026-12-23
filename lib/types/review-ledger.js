/**
 * Review annotation ledger deep module.
 *
 * Owns annotation parsing, open-count reads and the five annotation writeback
 * operations for both formal diagrams and candidate proposal overlays.
 * Callers receive committed `Diagram` projections; annotation line codecs,
 * author/target normalization and cascade rules stay inside this module.
 *
 * Mirrors `ReviewLedger` in `.arch/arch-model/impl/protocol/class-boundary.mmd`
 * and the writeback flow in `.arch/arch-model/impl/seq-annotation-writeback.mmd`.
 *
 * @module dsh-harness-arch-model-bundle/review-ledger
 */
import { appendAnnotationToMermaid, appendReplyToMermaid, clearResolvedAnnotationsFromMermaid, countOpenAnnotations, deleteAnnotationFromMermaid, parseAnnotations, setAnnotationStatusInMermaid, } from "./annotations.js";
import { ProposalOverlay } from "./proposal-overlay.js";
import { ArchNoWorkspaceError, inferDiagramKind, } from "./types.js";
function applyReviewMutation(current, mutation) {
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
 * Review annotation read/write ledger. It composes `WorkspaceStore` for formal
 * diagrams and `ProposalOverlay` for strict candidate writeback.
 */
export class ReviewLedger {
    store;
    overlay;
    constructor(store, overlay) {
        this.store = store;
        this.overlay = overlay ?? new ProposalOverlay(store, {
            countOpen: (mermaid) => this.countOpen(mermaid),
        });
    }
    countOpen(mermaid) {
        return countOpenAnnotations(mermaid);
    }
    readAnnotations(mermaid) {
        return parseAnnotations(mermaid);
    }
    async resolveWorkspaceRoot(target, signal) {
        if (typeof target === 'string')
            return target;
        const workspaceRoot = await this.store.resolveWorkspaceRoot(target, signal);
        if (workspaceRoot === undefined)
            throw new ArchNoWorkspaceError();
        return workspaceRoot;
    }
    async buildFormalDiagram(archRoot, cleanPath, mermaid) {
        const diff = await this.store.diffDiagram(archRoot, cleanPath, mermaid);
        return {
            path: cleanPath,
            kind: inferDiagramKind(cleanPath),
            mermaid,
            annotations: this.readAnnotations(mermaid),
            ...(diff !== undefined ? { diff } : {}),
        };
    }
    /**
     * Execute one annotation writeback.
     *
     * Candidate writeback is strict: invalid or missing candidates fail without
     * falling back to formal. The first changing write creates the candidate
     * overlay file (copy-on-write); formal writeback only overwrites an existing
     * formal file. Unchanged sources are never written.
     */
    async apply(target, relativePath, mutation, proposalId, signal) {
        const workspaceRoot = await this.resolveWorkspaceRoot(target, signal);
        const { archRoot, cleanPath } = await this.store.resolveExistingDiagram(workspaceRoot, relativePath);
        if (proposalId !== undefined && proposalId.trim().length > 0) {
            const resolved = await this.overlay.readCandidateDiagram(archRoot, proposalId, cleanPath);
            const { mermaid, changed } = applyReviewMutation(resolved.mermaid, mutation);
            if (changed) {
                await this.overlay.writeDiagram(archRoot, proposalId, cleanPath, mermaid);
            }
            const refreshed = changed
                ? await this.overlay.readCandidateDiagram(archRoot, proposalId, cleanPath)
                : resolved;
            return {
                path: cleanPath,
                kind: inferDiagramKind(cleanPath),
                mermaid: refreshed.mermaid,
                annotations: this.readAnnotations(refreshed.mermaid),
                proposalId: proposalId.trim(),
                proposalStatus: refreshed.proposalStatus,
                ...(refreshed.diff !== undefined ? { diff: refreshed.diff } : {}),
            };
        }
        const current = await this.store.read(archRoot, cleanPath);
        const { mermaid, changed } = applyReviewMutation(current, mutation);
        if (changed) {
            await this.store.writeExisting(archRoot, cleanPath, mermaid);
        }
        return await this.buildFormalDiagram(archRoot, cleanPath, mermaid);
    }
    async addAnnotation(target, relativePath, input, proposalId, signal) {
        return await this.apply(target, relativePath, { operation: 'add', input }, proposalId, signal);
    }
    async replyAnnotation(target, relativePath, annotationId, input, proposalId, signal) {
        return await this.apply(target, relativePath, { operation: 'reply', annotationId, input }, proposalId, signal);
    }
    async setAnnotationStatus(target, relativePath, annotationId, status, proposalId, signal) {
        return await this.apply(target, relativePath, { operation: 'set-status', annotationId, status }, proposalId, signal);
    }
    async deleteAnnotation(target, relativePath, annotationId, proposalId, signal) {
        return await this.apply(target, relativePath, { operation: 'delete', annotationId }, proposalId, signal);
    }
    async clearResolvedAnnotations(target, relativePath, proposalId, signal) {
        return await this.apply(target, relativePath, { operation: 'clear-resolved' }, proposalId, signal);
    }
}
//# sourceMappingURL=review-ledger.js.map
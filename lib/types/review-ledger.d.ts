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
import { type AddAnnotationInput, type ArchAnnotation, type ArchAnnotationStatus, type ReplyAnnotationInput } from './annotations.ts';
import { ProposalOverlay } from './proposal-overlay.ts';
import { type Diagram } from './types.ts';
import type { WorkspaceStore, WorkspaceTarget } from './workspace-store.ts';
export type { AddAnnotationInput, ArchAnnotation, ArchAnnotationKind, ArchAnnotationReply, ArchAnnotationStatus, ReplyAnnotationInput, } from './annotations.ts';
export interface ReviewReadPort {
    countOpen(mermaid: string): number;
    readAnnotations(mermaid: string): readonly ArchAnnotation[];
}
export type ReviewMutation = {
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
export interface ReviewWriteOperations {
    addAnnotation(target: WorkspaceTarget, relativePath: string, input: AddAnnotationInput, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
    replyAnnotation(target: WorkspaceTarget, relativePath: string, annotationId: string, input: ReplyAnnotationInput, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
    setAnnotationStatus(target: WorkspaceTarget, relativePath: string, annotationId: string, status: ArchAnnotationStatus, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
    deleteAnnotation(target: WorkspaceTarget, relativePath: string, annotationId: string, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
    clearResolvedAnnotations(target: WorkspaceTarget, relativePath: string, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
}
/**
 * Review annotation read/write ledger. It composes `WorkspaceStore` for formal
 * diagrams and `ProposalOverlay` for strict candidate writeback.
 */
export declare class ReviewLedger implements ReviewReadPort {
    private readonly store;
    private readonly overlay;
    constructor(store: WorkspaceStore, overlay?: ProposalOverlay);
    countOpen(mermaid: string): number;
    readAnnotations(mermaid: string): readonly ArchAnnotation[];
    private resolveWorkspaceRoot;
    private buildFormalDiagram;
    /**
     * Execute one annotation writeback.
     *
     * Candidate writeback is strict: invalid or missing candidates fail without
     * falling back to formal. The first changing write creates the candidate
     * overlay file (copy-on-write); formal writeback only overwrites an existing
     * formal file. Unchanged sources are never written.
     */
    apply(target: string | WorkspaceTarget, relativePath: string, mutation: ReviewMutation, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
    addAnnotation(target: string | WorkspaceTarget, relativePath: string, input: AddAnnotationInput, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
    replyAnnotation(target: string | WorkspaceTarget, relativePath: string, annotationId: string, input: ReplyAnnotationInput, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
    setAnnotationStatus(target: string | WorkspaceTarget, relativePath: string, annotationId: string, status: ArchAnnotationStatus, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
    deleteAnnotation(target: string | WorkspaceTarget, relativePath: string, annotationId: string, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
    clearResolvedAnnotations(target: string | WorkspaceTarget, relativePath: string, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
}
//# sourceMappingURL=review-ledger.d.ts.map
/**
 * Shared review DTO contract (`impl/protocol/dto-review.mmd`).
 * Pure types: safely consumed by both host and browser clients.
 * @module dsh-harness-arch-model-bundle/dto/review
 */
export type ArchAnnotationKind = 'proposal' | 'impl' | 'question' | 'design' | 'commonality' | 'accidental' | 'drift';
export type ArchAnnotationStatus = 'open' | 'resolved';
export interface ArchAnnotationReply {
    readonly author: string;
    readonly message: string;
    /** 1-based line number in the `.mmd` file, when the payload is bound to one. */
    readonly line?: number;
}
export interface ArchAnnotation {
    readonly id: string;
    readonly author: string;
    readonly kind: ArchAnnotationKind;
    readonly status: ArchAnnotationStatus;
    /** Target node/cluster/participant IDs, `#N` sequence steps, or `diagram`. */
    readonly targets: readonly string[];
    readonly message: string;
    readonly replies: readonly ArchAnnotationReply[];
    /** 1-based line number in the `.mmd` file, when the payload is bound to one. */
    readonly line?: number;
}
export interface AddAnnotationInput {
    readonly author?: string | undefined;
    readonly kind: ArchAnnotationKind;
    readonly targets: readonly string[];
    readonly message: string;
    readonly id?: string | undefined;
}
export interface ReplyAnnotationInput {
    readonly author?: string | undefined;
    readonly message: string;
}
export type ReviewWriteOperation = 'add' | 'reply' | 'set-status' | 'delete' | 'clear-resolved';
/** Shared write-request contract (`ReviewWritePayload` in dto-review). */
export interface ReviewWritePayload {
    readonly operation: ReviewWriteOperation;
    readonly path: string;
    readonly annotationId?: string;
    readonly author?: string;
    readonly kind?: ArchAnnotationKind;
    readonly targets?: readonly string[];
    readonly message?: string;
    readonly status?: ArchAnnotationStatus;
}
//# sourceMappingURL=review.d.ts.map
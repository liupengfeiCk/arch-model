/**
 * Structured inline collaboration & review annotations stored as standard
 * Mermaid `%% @review` and `%% @reply` trailer comments inside `.arch/*.mmd`.
 *
 * Canonical single-line format:
 *   %% @review id=r1 author=ai:architect kind=proposal status=open targets=CleanupProtocol | 把保存与删除清理合并成共性协议，请复核
 *   %% @reply to=r1 author=ai:verifier | 保存空角色时源码仍会扫描孤儿，与图上语义有偏差
 *   %% @reply to=r1 author=human | 以图为准，让实现者改代码别再空目标扫描
 *
 * Rules:
 * - 100% standard Mermaid comments (`%% ...`), ignored by every Mermaid renderer.
 * - Zero non-`.mmd` sidecar files under `.arch/`.
 * - Mutations ONLY touch `%% @review` / `%% @reply` lines and never alter the Mermaid diagram body.
 * @module dsh-harness-arch-model-bundle/annotations
 */
export type ArchAnnotationKind = 'proposal' | 'impl' | 'question' | 'design' | 'commonality' | 'drift';
export type ArchAnnotationStatus = 'open' | 'resolved';
export interface ArchAnnotationReply {
    /** e.g. `human`, `ai:architect`, `ai:verifier`, `ai:implementer`. */
    readonly author: string;
    readonly message: string;
    /** 1-based line number in the `.mmd` file. */
    readonly line: number;
}
export interface ArchAnnotation {
    readonly id: string;
    /** e.g. `human`, `ai`, `ai:architect`, `ai:verifier`, `ai:implementer`. */
    readonly author: string;
    readonly kind: ArchAnnotationKind;
    readonly status: ArchAnnotationStatus;
    /** Target Mermaid node/cluster/participant IDs, `#N` sequence steps, or `['diagram']`. */
    readonly targets: readonly string[];
    readonly message: string;
    /** Threaded follow-up replies (`%% @reply to=<id> ...`) in file order. */
    readonly replies: readonly ArchAnnotationReply[];
    /** 1-based line number in the `.mmd` file. */
    readonly line: number;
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
/**
 * Returns true if a single line is a `%% @review` or `%% @reply` comment line.
 */
export declare function isAnnotationCommentLine(lineText: string): boolean;
/**
 * Strip `%% @review` and `%% @reply` trailer comment lines from a Mermaid source
 * so Git body diffs compare only real architecture diagram content.
 */
export declare function stripAnnotationLines(mermaid: string): string;
/**
 * Parse a single `%% @review ...` line. Returns `null` if the line is not a review annotation.
 */
export declare function parseAnnotationLine(lineText: string, lineNumber: number): ArchAnnotation | null;
export interface ParsedReplyLine {
    readonly to: string;
    readonly author: string;
    readonly message: string;
    readonly line: number;
}
/**
 * Parse a single `%% @reply to=<id> author=<author> | <message>` line.
 */
export declare function parseReplyLine(lineText: string, lineNumber: number): ParsedReplyLine | null;
/**
 * Parse all `%% @review` annotations (with threaded `%% @reply` children) from a `.mmd` source string.
 */
export declare function parseAnnotations(mermaid: string): readonly ArchAnnotation[];
/**
 * Fast count of `status=open` review annotations in a `.mmd` file.
 */
export declare function countOpenAnnotations(mermaid: string): number;
/**
 * Serialize one annotation into a canonical `%% @review` single-line Mermaid comment.
 */
export declare function formatAnnotationLine(annotation: {
    readonly id: string;
    readonly author: string;
    readonly kind: ArchAnnotationKind;
    readonly status: ArchAnnotationStatus;
    readonly targets: readonly string[];
    readonly message: string;
}): string;
/**
 * Serialize one reply into a canonical `%% @reply` single-line Mermaid comment.
 */
export declare function formatReplyLine(reply: {
    readonly to: string;
    readonly author: string;
    readonly message: string;
}): string;
/**
 * Append a new `%% @review` annotation at the end of a `.mmd` source string without touching the diagram body.
 */
export declare function appendAnnotationToMermaid(mermaid: string, input: AddAnnotationInput): {
    readonly mermaid: string;
    readonly annotation: ArchAnnotation;
};
/**
 * Append a threaded `%% @reply` right after the target `%% @review` (and any existing replies to it).
 */
export declare function appendReplyToMermaid(mermaid: string, annotationId: string, input: ReplyAnnotationInput): {
    readonly mermaid: string;
    readonly found: boolean;
};
/**
 * Update the `status` (`open` | `resolved`) of a single `%% @review` line in-place.
 */
export declare function setAnnotationStatusInMermaid(mermaid: string, annotationId: string, status: ArchAnnotationStatus): {
    readonly mermaid: string;
    readonly found: boolean;
};
/**
 * Delete a single `%% @review` annotation line and all its threaded `%% @reply` lines.
 */
export declare function deleteAnnotationFromMermaid(mermaid: string, annotationId: string): {
    readonly mermaid: string;
    readonly found: boolean;
};
/**
 * Remove all `status=resolved` `%% @review` lines and their threaded `%% @reply` lines.
 */
export declare function clearResolvedAnnotationsFromMermaid(mermaid: string): {
    readonly mermaid: string;
    readonly removedCount: number;
};
//# sourceMappingURL=annotations.d.ts.map
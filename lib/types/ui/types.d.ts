/**
 * Client-side domain mirror for `.arch/` architecture models.
 * Keeps `src/ui/` decoupled from Node host modules.
 * @module dsh-harness-arch-model-bundle/ui/types
 */
export type DiagramKind = 'OVERVIEW' | 'DOMAIN' | 'CLASS' | 'DATA' | 'FLOW' | 'SEQUENCE' | 'STATE' | 'OTHER';
export type ArchAnnotationKind = 'proposal' | 'impl' | 'question' | 'design' | 'commonality' | 'drift';
export type ArchAnnotationStatus = 'open' | 'resolved';
export interface ArchAnnotationReply {
    readonly author: string;
    readonly message: string;
    readonly line: number;
}
export interface ArchAnnotation {
    readonly id: string;
    readonly author: string;
    readonly kind: ArchAnnotationKind;
    readonly status: ArchAnnotationStatus;
    readonly targets: readonly string[];
    readonly message: string;
    readonly replies: readonly ArchAnnotationReply[];
    readonly line: number;
}
export interface AddAnnotationRequest {
    readonly author?: string;
    readonly kind: ArchAnnotationKind;
    readonly targets: readonly string[];
    readonly message: string;
}
export interface ReplyAnnotationRequest {
    readonly author?: string;
    readonly message: string;
}
export type ArchGitFileStatus = 'added' | 'modified';
export interface DiagramNodeDiff {
    readonly id: string;
    readonly status: 'added' | 'modified';
    readonly beforeLabel?: string;
    readonly afterLabel?: string;
}
export interface DiagramRemovedNode {
    readonly id: string;
    readonly label: string;
}
export interface DiagramDiffLine {
    readonly type: 'context' | 'add' | 'del';
    readonly text: string;
    readonly oldLine?: number;
    readonly newLine?: number;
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
export interface Diagram {
    readonly path: string;
    readonly kind: DiagramKind;
    readonly mermaid: string;
    readonly annotations: readonly ArchAnnotation[];
    readonly diff?: DiagramDiff;
}
export interface TreeNode {
    readonly name: string;
    readonly path: string;
    readonly type: 'DIR' | 'DIAGRAM';
    readonly kind?: DiagramKind;
    readonly openAnnotations?: number;
    readonly gitStatus?: ArchGitFileStatus;
    readonly changedCount?: number;
    readonly children: readonly TreeNode[];
}
export interface ArchTree {
    readonly rootDir: string;
    readonly nodes: readonly TreeNode[];
    readonly gitAvailable?: boolean;
    readonly changedCount?: number;
}
//# sourceMappingURL=types.d.ts.map
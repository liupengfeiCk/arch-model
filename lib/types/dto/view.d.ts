/**
 * Shared view DTO contract (`impl/view/dto-view.mmd`).
 * Tree, graph, annotation projection, diff and candidate markers consumed by
 * both host and browser clients.
 * @module dsh-harness-arch-model-bundle/dto/view
 */
import type { ArchAnnotation } from './review.ts';
import type { ArchProposalFileStatus, ArchProposalSummary } from './proposal.ts';
export type DiagramKind = 'OVERVIEW' | 'DOMAIN' | 'CLASS' | 'DATA' | 'FLOW' | 'SEQUENCE' | 'STATE' | 'OTHER';
export type ArchGitFileStatus = 'added' | 'modified';
export interface DiagramNodeDiff {
    readonly id: string;
    readonly status: 'added' | 'modified';
    readonly beforeLabel?: string | undefined;
    readonly afterLabel?: string | undefined;
}
export interface DiagramRemovedNode {
    readonly id: string;
    readonly label: string;
}
export interface DiagramDiffLine {
    readonly type: 'context' | 'add' | 'del';
    readonly text: string;
    readonly oldLine?: number | undefined;
    readonly newLine?: number | undefined;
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
    readonly diff?: DiagramDiff | undefined;
    readonly proposalId?: string | undefined;
    readonly proposalStatus?: ArchProposalFileStatus | 'unchanged' | undefined;
    readonly candidateInvalid?: boolean | undefined;
    readonly candidateCleared?: boolean | undefined;
}
export interface TreeNode {
    readonly name: string;
    readonly path: string;
    readonly type: 'DIR' | 'DIAGRAM';
    readonly kind?: DiagramKind;
    readonly openAnnotations?: number;
    readonly gitStatus?: ArchGitFileStatus;
    readonly proposalStatus?: ArchProposalFileStatus;
    readonly changedCount?: number;
    readonly children: readonly TreeNode[];
}
export interface ArchTree {
    readonly rootDir: string;
    readonly nodes: readonly TreeNode[];
    readonly gitAvailable?: boolean;
    readonly changedCount?: number;
    readonly proposalId?: string;
    readonly proposals?: readonly ArchProposalSummary[];
    readonly candidateInvalid?: boolean;
    readonly candidateCleared?: boolean;
}
//# sourceMappingURL=view.d.ts.map
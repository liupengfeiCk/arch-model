/**
 * Shared view-only constants and formatting helpers used by the physically
 * split `ArchWebView` component boundaries.
 * @module dsh-harness-arch-model-bundle/ui/view-helpers
 */
import type { ArchAnnotationKind, DiagramKind, TreeNode } from './types.ts';
export declare const MIN_ZOOM = 0.25;
export declare const MAX_ZOOM = 3;
export declare const ZOOM_STEP = 0.15;
export declare const FIT_MIN_ZOOM = 0.35;
export declare const ANNOTATION_KINDS: readonly ArchAnnotationKind[];
export declare function clampZoom(value: number): number;
export declare function collectScopeChoices(nodes: readonly TreeNode[], currentPath: string | null): readonly string[];
export declare function defaultScopeForPath(currentPath: string | null, nodes: readonly TreeNode[]): readonly string[];
export declare function kindMeta(kind: DiagramKind | undefined): {
    label: string;
    className: string;
};
export declare function annotationKindClass(kind: ArchAnnotationKind): string;
export declare function formatAuthorBadge(author: string, labels: {
    readonly human: string;
    readonly ai: string;
}): {
    readonly label: string;
    readonly isHuman: boolean;
};
//# sourceMappingURL=view-helpers.d.ts.map
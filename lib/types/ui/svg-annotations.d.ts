/**
 * SVG node discovery, target resolution, and non-destructive three-corner overlay rendering
 * for Mermaid diagrams:
 * - Top-Left:     Git visual diff badges (`+` added emerald, `~` modified amber + hover before→after)
 * - Top-Right:    Collaboration annotation pins (`①` / `①·2` with reply counts) & multi-node dashed frames
 * - Bottom-Right: Clickable drill-down link indicators (`↗` sky-blue badge)
 *
 * Supports `flowchart`, `classDiagram`, `stateDiagram-v2`, and `sequenceDiagram`.
 * @module dsh-harness-arch-model-bundle/ui/svg-annotations
 */
import type { ArchAnnotation, ArchAnnotationKind, DiagramDiff } from './types.ts';
export interface AnnotationPalette {
    readonly stroke: string;
    readonly fill: string;
    readonly badgeBg: string;
}
export declare function kindPalette(kind: ArchAnnotationKind): AnnotationPalette;
/**
 * Extract the logical Mermaid node/class/state ID from a Mermaid SVG element's DOM `id`.
 * Mermaid v11 prefixes DOM IDs with the `<svg id>` (e.g. `arch-mmd-123-1-flowchart-SaveNoCleanup-9`).
 */
export declare function extractNodeIdFromDomId(domId: string, diagramId?: string): string | null;
/**
 * Stamp `data-arch-node-id` and `data-arch-node-label` on interactive Mermaid SVG elements
 * so users can click to annotate and `%% @review` / Git diff targets resolve reliably.
 */
export declare function stampInteractiveTargets(svgEl: SVGSVGElement): Map<string, Element>;
/**
 * Expand sequence step range tokens like `#1-#9`, `#1..#9`, `#1~#9`, `step:1-9`
 * into individual `#N` tokens while leaving non-range targets intact.
 */
export declare function expandTargetTokens(rawTargets: readonly string[]): string[];
/**
 * Resolve one target token to an SVG element.
 * Supports exact node ID, case-insensitive ID, sequence step (`#3`), and unambiguous label match.
 */
export declare function resolveTargetElement(svgEl: SVGSVGElement, targetIndex: ReadonlyMap<string, Element>, rawToken: string): Element | null;
export interface OverlayRenderOptions {
    readonly annotations: readonly ArchAnnotation[];
    readonly showResolved: boolean;
    readonly activeAnnotationId: string | null;
    readonly selectedTargets: readonly string[];
    readonly selectionTargets?: readonly string[] | undefined;
    readonly wholeDiagramSelected?: boolean | undefined;
    readonly annotateMode: boolean;
    readonly kindLabels: Readonly<Record<ArchAnnotationKind, string>>;
    readonly diff?: DiagramDiff | undefined;
    readonly showDiff?: boolean;
    readonly diffLabels?: {
        readonly added: string;
        readonly modified: string;
    };
}
/**
 * Render non-destructive SVG overlays on top of a Mermaid SVG:
 * - Bottom-right: clickable drill-down `↗` badges on every navigable node
 * - Top-left: Git diff node highlights (`+` added emerald, `~` modified amber with hover before→after)
 * - Top-right: collaboration annotation pins (`①` or `①·N` with reply count) & multi-node dashed frames
 * - Live blue selection preview in Annotate Mode
 */
export declare function renderSvgAnnotationOverlays(svgEl: SVGSVGElement, targetIndex: ReadonlyMap<string, Element>, options: OverlayRenderOptions): void;
/**
 * Compute stage-viewport-relative coordinates to anchor a floating thread popover card
 * neatly beside the target node(s) without clipping out of view.
 */
export declare function computeAnnotationPopoverAnchor(stageEl: HTMLDivElement, svgEl: SVGSVGElement, targetIndex: ReadonlyMap<string, Element>, annotation: ArchAnnotation, cardWidth?: number, cardHeight?: number): {
    readonly left: number;
    readonly top: number;
};
/**
 * Smoothly scroll the diagram stage viewport to center the target element(s) of an annotation.
 */
export declare function scrollStageToAnnotation(stageEl: HTMLDivElement, svgEl: SVGSVGElement, targetIndex: ReadonlyMap<string, Element>, annotation: ArchAnnotation): void;

/**
 * DiagramRenderer: owns offline Mermaid rendering, serial render cancellation,
 * theme-following re-render and the SVG canvas node wrapper. Rendering failures
 * are returned to DiagramStage so it can fall back to raw source.
 * @module dsh-harness-arch-model-bundle/ui/DiagramRenderer
 */
import { type MouseEventHandler, type ReactNode, type RefObject } from 'react';
import type { Diagram } from './types.ts';
export interface DiagramRendererState {
    readonly svg: string | null;
    readonly syntaxError: string | null;
    readonly svgMarkup: {
        readonly __html: string;
    } | undefined;
}
/** Render lifecycle half used by the stage orchestrator. */
export declare function useDiagramRenderer(diagram: Diagram | null): DiagramRendererState;
export interface DiagramRendererProps {
    readonly svgMarkup: {
        readonly __html: string;
    } | undefined;
    readonly annotateMode: boolean;
    readonly zoom: number;
    readonly wrapRef: RefObject<HTMLDivElement | null>;
    readonly onClick: MouseEventHandler<HTMLDivElement>;
}
/** Visual SVG canvas boundary rendered inside DiagramStage. */
export declare function DiagramRenderer(props: DiagramRendererProps): ReactNode;
//# sourceMappingURL=DiagramRenderer.d.ts.map
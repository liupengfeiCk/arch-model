/**
 * DiagramStage: owns visual/source/diff mode, zoom/pan/fit state and renders
 * the selected diagram's stage. DiagramRenderer supplies the SVG; AnnotationLayer
 * decorates it non-destructively; ReviewSurface supplies composer/popover/panel
 * slots so its anchored popover stays inside `.stageShell`.
 * @module dsh-harness-arch-model-bundle/ui/DiagramStage
 */
import { type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject, type WheelEvent } from 'react';
import { type DiagramRendererState } from './DiagramRenderer.tsx';
import { type AnnotationLayerProps } from './AnnotationLayer.tsx';
import type { ArchProposalSummary, Diagram } from './types.ts';
import type { ArchModelLocaleKey } from './locales.ts';
type ArchTranslate = (key: ArchModelLocaleKey) => string;
export interface StagePanState {
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
}
export interface DiagramStageState {
    readonly viewMode: 'visual' | 'source' | 'diff';
    readonly setViewMode: (mode: 'visual' | 'source' | 'diff') => void;
    readonly showDiffOverlay: boolean;
    readonly setShowDiffOverlay: (visible: boolean | ((prev: boolean) => boolean)) => void;
    readonly zoom: number;
    readonly setZoom: (updater: number | ((prev: number) => number)) => void;
    readonly isPanning: boolean;
    readonly stageRef: RefObject<HTMLDivElement | null>;
    readonly svgWrapRef: RefObject<HTMLDivElement | null>;
    readonly targetIndexRef: {
        current: Map<string, Element>;
    };
    readonly panStateRef: RefObject<StagePanState>;
    readonly handleFitCanvas: () => void;
    readonly handleStageWheel: (event: WheelEvent<HTMLDivElement>) => void;
    readonly handleMouseDown: (event: MouseEvent<HTMLDivElement>) => void;
    readonly handleMouseMove: (event: MouseEvent<HTMLDivElement>) => void;
    readonly stopPan: () => void;
}
export declare function useDiagramStageState(closePopover: () => void): DiagramStageState;
export interface DiagramStageProps {
    readonly t: ArchTranslate;
    readonly isEmpty: boolean;
    readonly treeError: string | null;
    readonly selectedPath: string | null;
    readonly treeLoading: boolean;
    readonly diagramError: string | null;
    readonly diagramLoading: boolean;
    readonly diagram: Diagram | null;
    readonly navNotice: string | null;
    readonly activeProposal: ArchProposalSummary | null;
    readonly annotateMode: boolean;
    readonly state: DiagramStageState;
    readonly renderer: DiagramRendererState;
    readonly annotation: AnnotationLayerProps;
    readonly reviewComposer: ReactNode;
    readonly reviewPopover: ReactNode;
    readonly reviewPanel: ReactNode;
    readonly selectionBar?: ReactNode;
    readonly handleSvgClick: (event: MouseEvent<HTMLDivElement>) => void;
    readonly handleStageKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
    readonly wholeDiagramSelected?: boolean;
    readonly navigateTo: (path: string, options?: {
        pushHistory?: boolean;
        expandAncestors?: boolean;
    }) => void;
}
export declare function DiagramStage(props: DiagramStageProps): ReactNode;
export {};

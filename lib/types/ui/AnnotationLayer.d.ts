/**
 * AnnotationLayer: non-destructive SVG overlays, native-click marker stamping,
 * diff markers, target highlights and whole-diagram discussion chips. It only
 * decorates the rendered SVG DOM; it never mutates diagram source.
 * @module dsh-harness-arch-model-bundle/ui/AnnotationLayer
 */
import { type ReactNode, type RefObject } from 'react';
import type { ArchAnnotation, ArchAnnotationKind, ArchTree, DiagramDiff } from './types.ts';
import type { ArchModelLocaleKey } from './locales.ts';
type ArchTranslate = (key: ArchModelLocaleKey) => string;
export interface AnnotationLayerProps {
    readonly svg: string | null;
    readonly tree: ArchTree | null;
    readonly selectedPath: string | null;
    readonly annotations: readonly ArchAnnotation[];
    readonly openDiagramNotes: readonly ArchAnnotation[];
    readonly showResolved: boolean;
    readonly activeAnnotationId: string | null;
    readonly selectedTargets: readonly string[];
    readonly contextSelectionTargets?: readonly string[] | undefined;
    readonly wholeDiagramSelected?: boolean | undefined;
    readonly annotateMode: boolean;
    readonly pendingFocusTargets: readonly string[] | null;
    readonly kindLabels: Record<ArchAnnotationKind, string>;
    readonly authorLabels: {
        readonly human: string;
        readonly ai: string;
    };
    readonly diff: DiagramDiff | undefined;
    readonly showDiffOverlay: boolean;
    readonly diffLabels: {
        readonly added: string;
        readonly modified: string;
    };
    readonly zoom: number;
    readonly stageRef: RefObject<HTMLDivElement | null>;
    readonly svgWrapRef: RefObject<HTMLDivElement | null>;
    readonly targetIndexRef: {
        current: Map<string, Element>;
    };
    readonly focusAnnotation: (ann: ArchAnnotation, openPopover?: boolean) => void;
    readonly t: ArchTranslate;
}
export declare function AnnotationLayer(props: AnnotationLayerProps): ReactNode;
export {};

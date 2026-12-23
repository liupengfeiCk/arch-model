/**
 * ReviewSurface: owns review filter/draft/selection/popover state and renders
 * the annotation composer, anchored thread popover and review panel. Annotation
 * actions are delegated to BoardClient; SessionBridge sends diagram-note
 * summaries. Success replaces the current diagram and refreshes the tree;
 * failures keep the current diagram, annotations and drafts intact.
 * @module dsh-harness-arch-model-bundle/ui/ReviewSurface
 */
import { type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import type { ArchAnnotation, ArchAnnotationKind } from './types.ts';
import type { ArchModelLocaleKey } from './locales.ts';
type ArchTranslate = (key: ArchModelLocaleKey) => string;
export interface PopoverAnchor {
    readonly annotationId: string;
    readonly left: number;
    readonly top: number;
}
export interface ReviewSurfaceState {
    readonly annotateMode: boolean;
    readonly setAnnotateMode: (updater: boolean | ((prev: boolean) => boolean)) => void;
    readonly selectedTargets: readonly string[];
    readonly setSelectedTargets: (targets: readonly string[] | ((prev: readonly string[]) => readonly string[])) => void;
    readonly draftKind: ArchAnnotationKind;
    readonly setDraftKind: (kind: ArchAnnotationKind) => void;
    readonly draftMessage: string;
    readonly setDraftMessage: (value: string) => void;
    readonly savingAnnotation: boolean;
    readonly setSavingAnnotation: (value: boolean) => void;
    readonly reviewPanelOpen: boolean;
    readonly setReviewPanelOpen: (value: boolean | ((prev: boolean) => boolean)) => void;
    readonly showResolved: boolean;
    readonly setShowResolved: (value: boolean) => void;
    readonly activeAnnotationId: string | null;
    readonly setActiveAnnotationId: (id: string | null) => void;
    readonly popoverState: PopoverAnchor | null;
    readonly setPopoverState: (state: PopoverAnchor | null) => void;
    readonly replyDraftById: Readonly<Record<string, string>>;
    readonly setReplyDraftById: (updater: (prev: Readonly<Record<string, string>>) => Readonly<Record<string, string>>) => void;
    readonly replyingId: string | null;
    readonly setReplyingId: (id: string | null) => void;
    readonly expandedReplyBoxId: string | null;
    readonly setExpandedReplyBoxId: (updater: string | null | ((prev: string | null) => string | null)) => void;
    readonly draftInputRef: RefObject<HTMLInputElement | null>;
    /** Clear drafts, selections and popover after an annotation action succeeds. */
    readonly clearAfterSuccess: () => void;
    readonly reset: () => void;
}
export declare function useReviewSurfaceState(): ReviewSurfaceState;
export interface ComposerProps {
    readonly variant: 'composer';
    readonly t: ArchTranslate;
    readonly kindLabels: Record<ArchAnnotationKind, string>;
    readonly selectedTargets: readonly string[];
    readonly draftKind: ArchAnnotationKind;
    readonly draftMessage: string;
    readonly savingAnnotation: boolean;
    readonly draftInputRef: RefObject<HTMLInputElement | null>;
    readonly onToggleTarget: (target: string) => void;
    readonly onClearTargets: () => void;
    readonly onDraftKindChange: (kind: ArchAnnotationKind) => void;
    readonly onDraftMessageChange: (value: string) => void;
    readonly onDraftKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
    readonly onSave: () => void;
    readonly onCancel: () => void;
}
export interface PopoverProps {
    readonly variant: 'popover';
    readonly t: ArchTranslate;
    readonly kindLabels: Record<ArchAnnotationKind, string>;
    readonly authorLabels: {
        readonly human: string;
        readonly ai: string;
    };
    readonly popoverState: PopoverAnchor;
    readonly annotation: ArchAnnotation;
    readonly replyDraftById: Readonly<Record<string, string>>;
    readonly replyingId: string | null;
    readonly onClose: () => void;
    readonly onReplyDraftChange: (id: string, value: string) => void;
    readonly onSendReply: (id: string) => void;
    readonly onToggleStatus: (annotation: ArchAnnotation) => void;
    readonly onDelete: (id: string) => void;
}
export interface PanelProps {
    readonly variant: 'panel';
    readonly t: ArchTranslate;
    readonly kindLabels: Record<ArchAnnotationKind, string>;
    readonly authorLabels: {
        readonly human: string;
        readonly ai: string;
    };
    readonly openAnnotations: readonly ArchAnnotation[];
    readonly resolvedAnnotations: readonly ArchAnnotation[];
    readonly visibleAnnotations: readonly ArchAnnotation[];
    readonly humanAnnotations: readonly ArchAnnotation[];
    readonly showResolved: boolean;
    readonly activeAnnotationId: string | null;
    readonly expandedReplyBoxId: string | null;
    readonly replyDraftById: Readonly<Record<string, string>>;
    readonly replyingId: string | null;
    readonly onClose: () => void;
    readonly onShowResolved: (value: boolean) => void;
    readonly onSendDiagramNotes: () => void;
    readonly onClearResolved: () => void;
    readonly onFocusAnnotation: (annotation: ArchAnnotation, openPopover?: boolean) => void;
    readonly onReplyDraftChange: (id: string, value: string) => void;
    readonly onSendReply: (id: string) => void;
    readonly onToggleReplyBox: (id: string) => void;
    readonly onToggleStatus: (annotation: ArchAnnotation) => void;
    readonly onDelete: (id: string) => void;
}
export type ReviewSurfaceProps = ComposerProps | PopoverProps | PanelProps;
export declare function ReviewSurface(props: ReviewSurfaceProps): ReactNode;
export {};
//# sourceMappingURL=ReviewSurface.d.ts.map
import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
/**
 * ReviewSurface: owns review filter/draft/selection/popover state and renders
 * the annotation composer, anchored thread popover and review panel. Annotation
 * actions are delegated to BoardClient; SessionBridge sends diagram-note
 * summaries. Success replaces the current diagram and refreshes the tree;
 * failures keep the current diagram, annotations and drafts intact.
 * @module dsh-harness-arch-model-bundle/ui/ReviewSurface
 */
import { useCallback, useRef, useState, } from 'react';
import { ANNOTATION_KINDS, annotationKindClass, formatAuthorBadge } from "./view-helpers.js";
import css from './ArchWebView.module.css';
export function useReviewSurfaceState() {
    const [annotateMode, setAnnotateMode] = useState(false);
    const [selectedTargets, setSelectedTargets] = useState([]);
    const [draftKind, setDraftKind] = useState('design');
    const [draftMessage, setDraftMessage] = useState('');
    const [savingAnnotation, setSavingAnnotation] = useState(false);
    const [reviewPanelOpen, setReviewPanelOpen] = useState(false);
    const [showResolved, setShowResolved] = useState(false);
    const [activeAnnotationId, setActiveAnnotationId] = useState(null);
    const [popoverState, setPopoverState] = useState(null);
    const [replyDraftById, setReplyDraftById] = useState({});
    const [replyingId, setReplyingId] = useState(null);
    const [expandedReplyBoxId, setExpandedReplyBoxId] = useState(null);
    const draftInputRef = useRef(null);
    const reset = useCallback(() => {
        setAnnotateMode(false);
        setSelectedTargets([]);
        setActiveAnnotationId(null);
        setPopoverState(null);
    }, []);
    const clearAfterSuccess = useCallback(() => {
        setDraftMessage('');
        setSelectedTargets([]);
        setActiveAnnotationId(null);
        setPopoverState(null);
        setReplyDraftById(() => ({}));
        setExpandedReplyBoxId(null);
        setReplyingId(null);
    }, []);
    return {
        annotateMode,
        setAnnotateMode,
        selectedTargets,
        setSelectedTargets,
        draftKind,
        setDraftKind,
        draftMessage,
        setDraftMessage,
        savingAnnotation,
        setSavingAnnotation,
        reviewPanelOpen,
        setReviewPanelOpen,
        showResolved,
        setShowResolved,
        activeAnnotationId,
        setActiveAnnotationId,
        popoverState,
        setPopoverState,
        replyDraftById,
        setReplyDraftById,
        replyingId,
        setReplyingId,
        expandedReplyBoxId,
        setExpandedReplyBoxId,
        draftInputRef,
        clearAfterSuccess,
        reset,
    };
}
export function ReviewSurface(props) {
    if (props.variant === 'composer')
        return _jsx(ReviewComposer, { ...props });
    if (props.variant === 'popover')
        return _jsx(ReviewPopover, { ...props });
    return _jsx(ReviewPanel, { ...props });
}
function ReviewComposer(props) {
    const { t, kindLabels, selectedTargets, draftKind, draftMessage, savingAnnotation, draftInputRef, onToggleTarget, onClearTargets, onDraftKindChange, onDraftMessageChange, onDraftKeyDown, onSave, onCancel, } = props;
    return (_jsxs("div", { className: css.composerBar, "data-arch-annotate-composer": true, children: [_jsxs("div", { className: css.composerRow, children: [_jsxs("div", { className: css.composerTargets, children: [selectedTargets.length === 0 ? (_jsxs("span", { className: css.targetChipDiagram, children: ["@", t('review.wholeDiagram')] })) : (selectedTargets.map(tok => (_jsxs("button", { type: "button", className: css.targetChip, onClick: () => { onToggleTarget(tok); }, title: tok, children: ["@", tok, " \u00D7"] }, tok)))), selectedTargets.length > 0 && (_jsx("button", { type: "button", className: css.linkBtn, onClick: onClearTargets, children: t('review.wholeDiagram') })), _jsx("span", { className: css.composerHint, children: t('review.composerHint') })] }), _jsx("div", { className: css.kindPills, children: ANNOTATION_KINDS.map(kind => (_jsx("button", { type: "button", className: `${css.kindPill} ${annotationKindClass(kind)} ${draftKind === kind ? css.kindPillActive : ''}`, onClick: () => { onDraftKindChange(kind); }, children: kindLabels[kind] }, kind))) })] }), _jsxs("div", { className: css.composerRow, children: [_jsx("input", { ref: draftInputRef, type: "text", className: css.composerInput, value: draftMessage, onChange: e => { onDraftMessageChange(e.target.value); }, onKeyDown: onDraftKeyDown, placeholder: t('review.placeholder'), disabled: savingAnnotation }), _jsx("button", { type: "button", className: `${css.btn} ${css.btnPrimary}`, onClick: onSave, disabled: savingAnnotation || draftMessage.trim().length === 0, children: t('review.save') }), _jsx("button", { type: "button", className: css.btn, onClick: onCancel, children: t('review.cancel') })] })] }));
}
function ReviewPopover(props) {
    const { t, kindLabels, authorLabels, popoverState, annotation, replyDraftById, replyingId, onClose, onReplyDraftChange, onSendReply, onToggleStatus, onDelete, } = props;
    const authorBadge = formatAuthorBadge(annotation.author, authorLabels);
    return (_jsxs("div", { className: css.threadPopover, style: { left: `${popoverState.left}px`, top: `${popoverState.top}px` }, onClick: e => { e.stopPropagation(); }, "data-arch-thread-popover": true, children: [_jsxs("div", { className: css.popoverHeader, children: [_jsxs("div", { className: css.reviewItemMeta, children: [_jsx("span", { className: `${css.reviewKindPill} ${annotationKindClass(annotation.kind)}`, children: kindLabels[annotation.kind] }), _jsx("span", { className: `${css.reviewAuthorPill} ${authorBadge.isHuman ? css.authorHuman : css.authorAi}`, children: authorBadge.label }), annotation.targets.map(tok => (_jsxs("span", { className: css.reviewTargetPill, children: ["@", tok.toLowerCase() === 'diagram' ? t('review.wholeDiagram') : tok] }, tok)))] }), _jsx("button", { type: "button", className: css.popoverCloseBtn, onClick: onClose, title: "Close", children: "\u00D7" })] }), _jsxs("div", { className: css.popoverBody, children: [_jsx("div", { className: css.reviewMessage, children: annotation.message }), annotation.replies.length > 0 && (_jsx("div", { className: css.replyList, children: annotation.replies.map((rep, rIdx) => {
                            const repAuthor = formatAuthorBadge(rep.author, authorLabels);
                            return (_jsxs("div", { className: css.replyItem, children: [_jsx("span", { className: `${css.reviewAuthorPill} ${repAuthor.isHuman ? css.authorHuman : css.authorAi}`, children: repAuthor.label }), _jsx("span", { className: css.replyText, children: rep.message })] }, `${rep.line}-${rIdx}`));
                        }) }))] }), _jsxs("div", { className: css.popoverFooter, children: [_jsxs("div", { className: css.replyInputRow, children: [_jsx("input", { type: "text", className: css.replyInput, value: replyDraftById[annotation.id] ?? '', onChange: (e) => { onReplyDraftChange(annotation.id, e.target.value); }, onKeyDown: (e) => {
                                    if (e.key === 'Enter' && !e.shiftKey) {
                                        e.preventDefault();
                                        onSendReply(annotation.id);
                                    }
                                    else if (e.key === 'Escape') {
                                        onClose();
                                    }
                                }, placeholder: t('review.replyPlaceholder'), disabled: replyingId === annotation.id }), _jsx("button", { type: "button", className: `${css.miniBtn} ${css.btnPrimary}`, onClick: () => { onSendReply(annotation.id); }, disabled: replyingId === annotation.id || (replyDraftById[annotation.id] ?? '').trim().length === 0, children: t('review.reply') })] }), _jsxs("div", { className: css.popoverActionRow, children: [_jsx("button", { type: "button", className: css.miniBtn, onClick: () => { onToggleStatus(annotation); }, children: annotation.status === 'resolved' ? t('review.reopen') : t('review.resolve') }), _jsx("button", { type: "button", className: `${css.miniBtn} ${css.miniBtnDanger}`, onClick: () => { onDelete(annotation.id); }, children: t('review.delete') })] })] })] }));
}
function ReviewPanel(props) {
    const { t, kindLabels, authorLabels, openAnnotations, resolvedAnnotations, visibleAnnotations, humanAnnotations, showResolved, activeAnnotationId, expandedReplyBoxId, replyDraftById, replyingId, onClose, onShowResolved, onSendDiagramNotes, onClearResolved, onFocusAnnotation, onReplyDraftChange, onSendReply, onToggleReplyBox, onToggleStatus, onDelete, } = props;
    return (_jsxs("section", { className: css.reviewPanel, "aria-label": t('review.panelTitle'), children: [_jsxs("div", { className: css.reviewPanelHeader, children: [_jsxs("div", { className: css.reviewPanelTitleGroup, children: [_jsx("span", { className: css.reviewPanelTitle, children: t('review.panelTitle') }), _jsxs("span", { className: css.reviewSummary, children: [openAnnotations.length, " ", t('review.openCount'), resolvedAnnotations.length > 0 ? ` · ${resolvedAnnotations.length} ${t('review.resolvedCount')}` : ''] })] }), _jsxs("div", { className: css.reviewPanelActions, children: [humanAnnotations.length > 0 && (_jsxs("button", { type: "button", className: `${css.btn} ${css.btnEvolve}`, onClick: onSendDiagramNotes, title: t('review.sendToChatTooltip'), children: ["\u2197 ", t('review.sendToChat')] })), _jsxs("div", { className: css.segmented, children: [_jsx("button", { type: "button", className: `${css.segBtn} ${!showResolved ? css.segBtnActive : ''}`, onClick: () => { onShowResolved(false); }, children: t('review.filterOpen') }), _jsx("button", { type: "button", className: `${css.segBtn} ${showResolved ? css.segBtnActive : ''}`, onClick: () => { onShowResolved(true); }, children: t('review.filterAll') })] }), resolvedAnnotations.length > 0 && (_jsx("button", { type: "button", className: css.btn, onClick: onClearResolved, children: t('review.clearResolved') })), _jsx("button", { type: "button", className: css.btn, onClick: onClose, title: "Close", children: "\u25BE" })] })] }), _jsx("div", { className: css.reviewList, children: visibleAnnotations.length === 0 ? (_jsx("div", { className: css.reviewEmpty, children: t('review.empty') })) : (visibleAnnotations.map((ann, idx) => {
                    const isActive = activeAnnotationId === ann.id;
                    const isResolved = ann.status === 'resolved';
                    const authorBadge = formatAuthorBadge(ann.author, authorLabels);
                    const showReplyBox = expandedReplyBoxId === ann.id;
                    return (_jsxs("div", { className: `${css.reviewItem} ${isActive ? css.reviewItemActive : ''} ${isResolved ? css.reviewItemResolved : ''}`, onClick: () => { onFocusAnnotation(ann, true); }, children: [_jsx("span", { className: `${css.reviewIndex} ${annotationKindClass(ann.kind)}`, children: idx + 1 }), _jsxs("div", { className: css.reviewItemBody, children: [_jsxs("div", { className: css.reviewItemMeta, children: [_jsx("span", { className: `${css.reviewKindPill} ${annotationKindClass(ann.kind)}`, children: kindLabels[ann.kind] }), _jsx("span", { className: `${css.reviewAuthorPill} ${authorBadge.isHuman ? css.authorHuman : css.authorAi}`, children: authorBadge.label }), ann.targets.map(tok => (_jsxs("span", { className: css.reviewTargetPill, children: ["@", tok.toLowerCase() === 'diagram' ? t('review.wholeDiagram') : tok] }, tok))), ann.replies.length > 0 && (_jsxs("span", { className: css.replyCountPill, children: [ann.replies.length, " ", t('review.repliesCount')] }))] }), _jsx("div", { className: css.reviewMessage, children: ann.message }), ann.replies.length > 0 && (_jsx("div", { className: css.replyList, children: ann.replies.map((rep, rIdx) => {
                                            const repAuthor = formatAuthorBadge(rep.author, authorLabels);
                                            return (_jsxs("div", { className: css.replyItem, children: [_jsx("span", { className: `${css.reviewAuthorPill} ${repAuthor.isHuman ? css.authorHuman : css.authorAi}`, children: repAuthor.label }), _jsx("span", { className: css.replyText, children: rep.message })] }, `${rep.line}-${rIdx}`));
                                        }) })), showReplyBox && (_jsxs("div", { className: css.replyInputRow, onClick: e => { e.stopPropagation(); }, children: [_jsx("input", { type: "text", className: css.replyInput, value: replyDraftById[ann.id] ?? '', onChange: (e) => { onReplyDraftChange(ann.id, e.target.value); }, onKeyDown: (e) => {
                                                    if (e.key === 'Enter' && !e.shiftKey) {
                                                        e.preventDefault();
                                                        onSendReply(ann.id);
                                                    }
                                                    else if (e.key === 'Escape') {
                                                        onToggleReplyBox(ann.id);
                                                    }
                                                }, placeholder: t('review.replyPlaceholder'), disabled: replyingId === ann.id, autoFocus: true }), _jsx("button", { type: "button", className: `${css.miniBtn} ${css.btnPrimary}`, onClick: () => { onSendReply(ann.id); }, disabled: replyingId === ann.id || (replyDraftById[ann.id] ?? '').trim().length === 0, children: t('review.reply') })] }))] }), _jsxs("div", { className: css.reviewItemActions, onClick: e => { e.stopPropagation(); }, children: [_jsx("button", { type: "button", className: css.miniBtn, onClick: () => { onToggleReplyBox(ann.id); }, children: t('review.reply') }), _jsx("button", { type: "button", className: css.miniBtn, onClick: () => { onToggleStatus(ann); }, children: isResolved ? t('review.reopen') : t('review.resolve') }), _jsx("button", { type: "button", className: `${css.miniBtn} ${css.miniBtnDanger}`, onClick: () => { onDelete(ann.id); }, children: t('review.delete') })] })] }, ann.id));
                })) })] }));
}
//# sourceMappingURL=ReviewSurface.js.map
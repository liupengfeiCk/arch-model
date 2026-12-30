import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
/**
 * AnnotationLayer: non-destructive SVG overlays, native-click marker stamping,
 * diff markers, target highlights and whole-diagram discussion chips. It only
 * decorates the rendered SVG DOM; it never mutates diagram source.
 * @module dsh-harness-arch-model-bundle/ui/AnnotationLayer
 */
import { useEffect } from 'react';
import { renderSvgAnnotationOverlays, scrollStageToAnnotation, stampInteractiveTargets, } from "./svg-annotations.js";
import { resolveDiagramLink } from "./nav-links.js";
import { annotationKindClass, formatAuthorBadge } from "./view-helpers.js";
import css from './ArchWebView.module.css';
const XLINK_NS = 'http://www.w3.org/1999/xlink';
export function AnnotationLayer(props) {
    const { svg, tree, selectedPath, annotations, showResolved, activeAnnotationId, selectedTargets, contextSelectionTargets, wholeDiagramSelected, annotateMode, pendingFocusTargets, kindLabels, diff, showDiffOverlay, diffLabels, zoom, stageRef, svgWrapRef, targetIndexRef, t, } = props;
    // Post-render SVG enhancement: natural viewBox sizing, node IDs and native
    // click marker stamping. e4 keeps native click as the only navigation path.
    useEffect(() => {
        const wrap = svgWrapRef.current;
        if (wrap === null || svg === null)
            return;
        const svgEl = wrap.querySelector('svg');
        if (svgEl === null)
            return;
        const vb = svgEl.viewBox?.baseVal;
        if (vb && vb.width > 0 && vb.height > 0) {
            svgEl.style.width = `${Math.ceil(vb.width)}px`;
            svgEl.style.height = `${Math.ceil(vb.height)}px`;
            svgEl.style.maxWidth = 'none';
        }
        targetIndexRef.current = stampInteractiveTargets(svgEl);
        if (tree === null)
            return;
        const anchors = svgEl.querySelectorAll('a');
        for (const anchor of anchors) {
            const href = anchor.getAttribute('data-arch-href') ?? anchor.getAttribute('href') ?? anchor.getAttribute('xlink:href') ?? '';
            if (href.length === 0)
                continue;
            const resolved = resolveDiagramLink(href, selectedPath, tree);
            if (resolved.kind === 'diagram') {
                // Keep the resolved link only as inert data so no browser/Electron
                // default action can ever navigate to a relative `.mmd` path.
                anchor.setAttribute('data-arch-href', href);
                anchor.removeAttribute('target');
                anchor.removeAttribute('href');
                anchor.removeAttributeNS(XLINK_NS, 'href');
                anchor.removeAttribute('xlink:href');
                anchor.setAttribute('data-arch-clickable', 'true');
                if (!anchor.hasAttribute('title') && anchor.querySelector('title') === null) {
                    const titleEl = document.createElementNS('http://www.w3.org/2000/svg', 'title');
                    titleEl.textContent = `${t('viewer.nav.jumpTo')}.arch/${resolved.path}`;
                    anchor.appendChild(titleEl);
                }
            }
            else if (resolved.kind === 'external') {
                anchor.setAttribute('data-arch-clickable', 'external');
            }
        }
    }, [svg, selectedPath, tree, t, svgWrapRef, targetIndexRef]);
    // Non-destructive SVG overlays: extra clickable marks, Git diff marks and
    // collaboration pins/highlights.
    useEffect(() => {
        const wrap = svgWrapRef.current;
        if (wrap === null || svg === null)
            return;
        const svgEl = wrap.querySelector('svg');
        if (svgEl === null)
            return;
        const raf = requestAnimationFrame(() => {
            if (targetIndexRef.current.size === 0 || svgEl.querySelector('[data-arch-node-id]') === null) {
                targetIndexRef.current = stampInteractiveTargets(svgEl);
            }
            renderSvgAnnotationOverlays(svgEl, targetIndexRef.current, {
                annotations,
                showResolved,
                activeAnnotationId,
                selectedTargets: annotateMode ? selectedTargets : (pendingFocusTargets ?? []),
                selectionTargets: contextSelectionTargets ?? [],
                wholeDiagramSelected: wholeDiagramSelected === true,
                annotateMode,
                kindLabels,
                diff,
                showDiff: showDiffOverlay,
                diffLabels,
            });
            if (pendingFocusTargets !== null && pendingFocusTargets.length > 0 && stageRef.current !== null) {
                scrollStageToAnnotation(stageRef.current, svgEl, targetIndexRef.current, {
                    id: '__edge__',
                    author: 'ai',
                    kind: 'question',
                    status: 'open',
                    targets: pendingFocusTargets,
                    message: '',
                    replies: [],
                    line: 0,
                });
            }
        });
        return () => { cancelAnimationFrame(raf); };
    }, [
        svg,
        tree,
        annotations,
        showResolved,
        activeAnnotationId,
        annotateMode,
        selectedTargets,
        contextSelectionTargets,
        wholeDiagramSelected,
        pendingFocusTargets,
        kindLabels,
        diff,
        showDiffOverlay,
        diffLabels,
        zoom,
        stageRef,
        svgWrapRef,
        targetIndexRef,
    ]);
    const { openDiagramNotes, authorLabels, focusAnnotation } = props;
    return (_jsxs(_Fragment, { children: [showDiffOverlay && diff && diff.removedNodes.length > 0 && !annotateMode && (_jsxs("div", { className: css.evaporatedInlineRow, children: [_jsx("span", { className: css.evaporatedInlineTag, children: t('diff.removedNodes') }), diff.removedNodes.map(rn => (_jsxs("span", { className: css.evaporatedInlineChip, title: rn.label, children: ["\u2212", rn.id] }, rn.id)))] })), openDiagramNotes.length > 0 && !annotateMode && (_jsx("div", { className: css.diagramNoteStrip, children: openDiagramNotes.map((ann) => {
                    const authorBadge = formatAuthorBadge(ann.author, authorLabels);
                    return (_jsxs("button", { type: "button", className: `${css.diagramNoteChip} ${annotationKindClass(ann.kind)}`, onClick: () => { focusAnnotation(ann, true); }, children: [_jsxs("span", { className: css.diagramNoteTag, children: [t('review.diagramBanner'), " \u00B7 ", kindLabels[ann.kind]] }), _jsx("span", { className: css.diagramNoteAuthor, children: authorBadge.label }), _jsx("span", { className: css.diagramNoteMsg, children: ann.message }), ann.replies.length > 0 && (_jsxs("span", { className: css.replyCountPill, children: [ann.replies.length, " ", t('review.repliesCount')] }))] }, ann.id));
                }) }))] }));
}

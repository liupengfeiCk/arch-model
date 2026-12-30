import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
/**
 * DiagramStage: owns visual/source/diff mode, zoom/pan/fit state and renders
 * the selected diagram's stage. DiagramRenderer supplies the SVG; AnnotationLayer
 * decorates it non-destructively; ReviewSurface supplies composer/popover/panel
 * slots so its anchored popover stays inside `.stageShell`.
 * @module dsh-harness-arch-model-bundle/ui/DiagramStage
 */
import { useCallback, useRef, useState, } from 'react';
import { ArchDiagramIcon } from "./ArchIcon.js";
import { proposalChangedDiagrams } from "./board-state.js";
import { clampZoom, FIT_MIN_ZOOM, ZOOM_STEP } from "./view-helpers.js";
import { DiagramRenderer } from "./DiagramRenderer.js";
import { AnnotationLayer } from "./AnnotationLayer.js";
import css from './ArchWebView.module.css';
export function useDiagramStageState(closePopover) {
    const [viewMode, setViewMode] = useState('visual');
    const [showDiffOverlay, setShowDiffOverlay] = useState(true);
    const [zoom, setZoom] = useState(1);
    const [isPanning, setIsPanning] = useState(false);
    const stageRef = useRef(null);
    const svgWrapRef = useRef(null);
    const targetIndexRef = useRef(new Map());
    const panStateRef = useRef({
        active: false,
        moved: false,
        startX: 0,
        startY: 0,
        scrollLeft: 0,
        scrollTop: 0,
    });
    const closePopoverRef = useRef(closePopover);
    closePopoverRef.current = closePopover;
    const handleFitCanvas = useCallback(() => {
        const stage = stageRef.current;
        const wrap = svgWrapRef.current;
        const svgEl = wrap?.querySelector('svg');
        if (!stage || !svgEl) {
            setZoom(1);
            return;
        }
        const vb = svgEl.viewBox?.baseVal;
        const naturalW = (vb && vb.width > 0) ? vb.width : svgEl.getBoundingClientRect().width / Math.max(zoom, 0.01);
        const naturalH = (vb && vb.height > 0) ? vb.height : svgEl.getBoundingClientRect().height / Math.max(zoom, 0.01);
        if (naturalW <= 0 || naturalH <= 0) {
            setZoom(1);
            return;
        }
        const availW = Math.max(stage.clientWidth - 32, 120);
        const availH = Math.max(stage.clientHeight - 32, 120);
        const fit = Math.min(availW / naturalW, availH / naturalH, 1.5);
        setZoom(clampZoom(Math.max(fit, FIT_MIN_ZOOM)));
    }, [zoom]);
    const handleStageWheel = useCallback((e) => {
        if (!e.ctrlKey && !e.metaKey)
            return;
        e.preventDefault();
        const delta = e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
        setZoom(z => clampZoom(z + delta));
    }, []);
    const handleMouseDown = useCallback((e) => {
        if (e.button !== 0 || stageRef.current === null)
            return;
        panStateRef.current = {
            active: true,
            moved: false,
            startX: e.clientX,
            startY: e.clientY,
            scrollLeft: stageRef.current.scrollLeft,
            scrollTop: stageRef.current.scrollTop,
        };
        setIsPanning(true);
    }, []);
    const handleMouseMove = useCallback((e) => {
        if (!panStateRef.current.active || stageRef.current === null)
            return;
        const dx = e.clientX - panStateRef.current.startX;
        const dy = e.clientY - panStateRef.current.startY;
        if (!panStateRef.current.moved && Math.hypot(dx, dy) > 5) {
            panStateRef.current.moved = true;
            closePopoverRef.current();
        }
        stageRef.current.scrollLeft = panStateRef.current.scrollLeft - dx;
        stageRef.current.scrollTop = panStateRef.current.scrollTop - dy;
    }, []);
    const stopPan = useCallback(() => {
        if (!panStateRef.current.active)
            return;
        panStateRef.current.active = false;
        setIsPanning(false);
    }, []);
    return {
        viewMode,
        setViewMode,
        showDiffOverlay,
        setShowDiffOverlay,
        zoom,
        setZoom,
        isPanning,
        stageRef,
        svgWrapRef,
        targetIndexRef,
        panStateRef,
        handleFitCanvas,
        handleStageWheel,
        handleMouseDown,
        handleMouseMove,
        stopPan,
    };
}
export function DiagramStage(props) {
    const { t, isEmpty, treeError, selectedPath, treeLoading, diagramError, diagramLoading, diagram, navNotice, activeProposal, annotateMode, state, renderer, annotation, reviewComposer, reviewPopover, reviewPanel, selectionBar, handleSvgClick, handleStageKeyDown, wholeDiagramSelected, navigateTo, } = props;
    const { viewMode, zoom, isPanning, stageRef, svgWrapRef, handleStageWheel, handleMouseDown, handleMouseMove, stopPan, } = state;
    const { syntaxError, svgMarkup } = renderer;
    return (_jsx("main", { className: css.viewerPane, children: treeError !== null ? (_jsxs("div", { className: css.errorBanner, children: [_jsx("div", { className: css.errorTitle, children: t('viewer.error.readTitle') }), _jsx("div", { className: css.errorDetail, children: treeError })] })) : isEmpty ? (_jsxs("div", { className: css.emptyState, "data-arch-state": "empty", children: [_jsx(ArchDiagramIcon, { size: 32 }), _jsx("p", { className: css.emptyTitle, children: t('tree.empty.title') }), _jsx("p", { className: css.emptyBody, children: t('tree.empty.body') })] })) : selectedPath === null ? (_jsx("div", { className: css.emptyState, children: _jsx("p", { className: css.emptyBody, children: treeLoading ? t('viewer.loading') : t('viewer.selectHint') }) })) : diagramError !== null ? (_jsxs("div", { className: css.errorBanner, "data-arch-state": "read-error", children: [_jsx("div", { className: css.errorTitle, children: t('viewer.error.readTitle') }), _jsx("div", { className: css.errorDetail, children: diagramError })] })) : diagram === null && diagramLoading ? (_jsx("div", { className: css.emptyState, children: _jsx("p", { className: css.emptyBody, children: t('viewer.loading') }) })) : diagram !== null && viewMode === 'diff' ? (_jsx("div", { className: css.diffWrap, children: diagram.diff === undefined || diagram.diff.fileStatus === 'unchanged' ? (_jsx("div", { className: css.emptyState, children: _jsx("p", { className: css.emptyBody, children: t('diff.empty') }) })) : (_jsxs(_Fragment, { children: [_jsxs("div", { className: css.diffHeaderBar, children: [_jsx("span", { className: diagram.diff.fileStatus === 'added' ? css.gitBadgeAdded : css.gitBadgeModified, children: diagram.diff.fileStatus === 'added' ? t('diff.fileAdded') : t('diff.fileModified') }), _jsxs("span", { className: css.diffRefLabel, children: [diagram.diff.baseRef, " \u2192 Working Tree"] }), _jsxs("span", { className: css.diffStatAdd, children: ["+", diagram.diff.addedLines] }), _jsxs("span", { className: css.diffStatDel, children: ["\u2212", diagram.diff.removedLines] }), diagram.diff.nodes.length > 0 && (_jsxs("span", { className: css.diffNodeCount, children: [diagram.diff.nodes.filter(n => n.status === 'added').length, " + \u00B7 ", diagram.diff.nodes.filter(n => n.status === 'modified').length, " ~"] }))] }), _jsx("div", { className: css.diffLinesBox, children: diagram.diff.lines.map((line, i) => (_jsxs("div", { className: `${css.diffLine} ${line.type === 'add' ? css.diffLineAdd : line.type === 'del' ? css.diffLineDel : ''}`, children: [_jsx("span", { className: css.diffLineNum, children: line.oldLine ?? '' }), _jsx("span", { className: css.diffLineNum, children: line.newLine ?? '' }), _jsx("span", { className: css.diffLineSign, children: line.type === 'add' ? '+' : line.type === 'del' ? '−' : ' ' }), _jsx("span", { className: css.diffLineText, children: line.text })] }, i))) })] })) })) : diagram !== null && (viewMode === 'source' || syntaxError !== null) ? (_jsxs(_Fragment, { children: [syntaxError !== null && (_jsxs("div", { className: css.errorBanner, "data-arch-state": "syntax-fallback", children: [_jsx("div", { className: css.errorTitle, children: t('viewer.error.syntaxTitle') }), _jsx("div", { className: css.errorDetail, children: syntaxError })] })), _jsx("div", { className: css.sourceWrap, children: _jsx("pre", { className: css.sourceCode, children: diagram.mermaid }) })] })) : (_jsxs(_Fragment, { children: [navNotice !== null && (_jsx("div", { className: css.navNotice, role: "status", children: navNotice })), annotateMode && reviewComposer, _jsx(AnnotationLayer, { ...annotation }), diagram?.proposalStatus === 'deleted' && (_jsxs("div", { className: css.deletedBanner, role: "status", children: ["\u2726 ", t('evolve.deletedBanner')] })), activeProposal !== null && diagram?.proposalStatus === 'unchanged' && (() => {
                    const changedList = proposalChangedDiagrams(activeProposal);
                    return (_jsxs("div", { className: css.unchangedBanner, role: "status", children: [_jsx("span", { children: t('evolve.unchangedBanner') }), changedList.length > 0 && (_jsxs("button", { type: "button", className: css.linkBtn, onClick: () => {
                                    navigateTo(changedList[0], { pushHistory: true, expandAncestors: true });
                                }, children: [t('evolve.jumpToChanged'), " (", changedList.length, ") \u2192"] }))] }));
                })(), _jsxs("div", { className: css.stageShell, children: [_jsx("div", { ref: stageRef, className: `${css.stage} ${isPanning ? css.stagePanning : ''} ${annotateMode ? css.stageAnnotate : ''} ${wholeDiagramSelected === true ? css.stageWholeSelected : ''}`, tabIndex: 0, onWheel: handleStageWheel, onMouseDown: handleMouseDown, onMouseMove: handleMouseMove, onMouseUp: stopPan, onMouseLeave: stopPan, onKeyDown: handleStageKeyDown, onDoubleClick: (event) => {
                                event.preventDefault();
                                event.stopPropagation();
                            }, "data-arch-state": "rendered", children: _jsx(DiagramRenderer, { svgMarkup: svgMarkup, annotateMode: annotateMode, zoom: zoom, wrapRef: svgWrapRef, onClick: handleSvgClick }) }), selectionBar, reviewPopover] }), reviewPanel] })) }));
}

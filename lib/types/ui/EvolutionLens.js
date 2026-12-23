import { jsxs as _jsxs, jsx as _jsx, Fragment as _Fragment } from "react/jsx-runtime";
/**
 * EvolutionLens: candidate graph/coverage/complexity ledger, edge verdicts,
 * diff/approval/archive controls and the evolution launch drawer. Actions are
 * submitted through BoardClient; evolution/feedback/handoff prompts are sent
 * through SessionBridge.
 * @module dsh-harness-arch-model-bundle/ui/EvolutionLens
 */
import { useState } from 'react';
import { proposalEndAction } from "./BoardClient.js";
import css from './ArchWebView.module.css';
export function useEvolutionLensState() {
    const [decisionExpanded, setDecisionExpanded] = useState(false);
    const [evolveDrawerOpen, setEvolveDrawerOpen] = useState(false);
    const [evolveScopes, setEvolveScopes] = useState([]);
    const [evolveLever, setEvolveLever] = useState('question-edge');
    const [evolveIntuition, setEvolveIntuition] = useState('');
    const [adoptConfirming, setAdoptConfirming] = useState(false);
    const [discardConfirming, setDiscardConfirming] = useState(false);
    const [busyProposalAction, setBusyProposalAction] = useState(false);
    const [updatingEdgeId, setUpdatingEdgeId] = useState(null);
    return {
        decisionExpanded,
        setDecisionExpanded,
        evolveDrawerOpen,
        setEvolveDrawerOpen,
        evolveScopes,
        setEvolveScopes,
        evolveLever,
        setEvolveLever,
        evolveIntuition,
        setEvolveIntuition,
        adoptConfirming,
        setAdoptConfirming,
        discardConfirming,
        setDiscardConfirming,
        busyProposalAction,
        setBusyProposalAction,
        updatingEdgeId,
        setUpdatingEdgeId,
    };
}
export function EvolutionLens(props) {
    const { t, lens, activeProposalId, activeProposal, proposals, scopeChoices, humanAnnotations, onToggleEvolveScope, onLaunchEvolution, onSelectLens, onConfirmApproveProposal, onDiscardProposal, onLocateEdgeDecision, onSetEdgeVerdict, onSendProposalFeedback, } = props;
    const { decisionExpanded, setDecisionExpanded, evolveDrawerOpen, setEvolveDrawerOpen, evolveScopes, evolveLever, setEvolveLever, evolveIntuition, setEvolveIntuition, adoptConfirming, setAdoptConfirming, discardConfirming, setDiscardConfirming, busyProposalAction, updatingEdgeId, } = lens;
    return (_jsxs(_Fragment, { children: [evolveDrawerOpen && (_jsxs("div", { className: css.evolveDrawer, "data-arch-evolve-drawer": true, children: [_jsxs("div", { className: css.evolveDrawerHeader, children: [_jsxs("span", { className: css.evolveDrawerTitle, children: ["\u2726 ", t('evolve.drawerTitle')] }), humanAnnotations.length > 0 && (_jsxs("span", { className: css.evolveHintBadge, children: [t('evolve.humanHintsCount'), humanAnnotations.length] }))] }), scopeChoices.length > 0 && (_jsxs("div", { className: css.evolveFieldRow, children: [_jsx("span", { className: css.evolveFieldLabel, children: t('evolve.scopeLabel') }), _jsx("div", { className: css.evolveScopeChips, children: scopeChoices.map((sc) => {
                                    const active = evolveScopes.includes(sc);
                                    return (_jsxs("button", { type: "button", className: `${css.evolveScopeChip} ${active ? css.evolveScopeChipActive : ''}`, onClick: () => { onToggleEvolveScope(sc); }, children: [active ? '✓ ' : '', ".arch/", sc] }, sc));
                                }) })] })), _jsxs("div", { className: css.evolveFieldRow, children: [_jsx("span", { className: css.evolveFieldLabel, children: t('evolve.leverLabel') }), _jsx("div", { className: css.evolveLeverPills, children: [
                                    ['localize', 'evolve.lever.localize'],
                                    ['question-edge', 'evolve.lever.questionEdge'],
                                    ['paradigm', 'evolve.lever.paradigm'],
                                ].map(([leverKey, localeKey]) => (_jsx("button", { type: "button", className: `${css.evolveLeverPill} ${evolveLever === leverKey ? css.evolveLeverPillActive : ''}`, onClick: () => { setEvolveLever(leverKey); }, children: t(localeKey) }, leverKey))) })] }), _jsxs("div", { className: css.composerRow, children: [_jsx("input", { type: "text", className: css.composerInput, value: evolveIntuition, onChange: (e) => { setEvolveIntuition(e.target.value); }, onKeyDown: (e) => {
                                    if (e.key === 'Enter' && !e.shiftKey) {
                                        e.preventDefault();
                                        onLaunchEvolution();
                                    }
                                    else if (e.key === 'Escape') {
                                        setEvolveDrawerOpen(false);
                                    }
                                }, placeholder: t('evolve.intuitionPlaceholder') }), _jsx("button", { type: "button", className: `${css.btn} ${css.btnPrimary}`, onClick: onLaunchEvolution, children: t('evolve.launch') }), _jsx("button", { type: "button", className: css.btn, onClick: () => { setEvolveDrawerOpen(false); }, children: t('evolve.close') })] })] })), proposals.length > 0 && (_jsxs("div", { className: css.lensBar, "data-arch-lens-bar": true, children: [_jsxs("div", { className: css.lensTabs, children: [_jsxs("button", { type: "button", className: `${css.lensTab} ${activeProposalId === null ? css.lensTabActiveCurrent : ''}`, onClick: () => { onSelectLens(null); }, "data-arch-lens": "current", children: ["\u25CF ", t('evolve.lens.current')] }), proposals.map((prop) => {
                                const isSelected = activeProposalId === prop.id;
                                const remainingCount = prop.modifiedDiagrams.length + prop.addedDiagrams.length + prop.deletedDiagrams.length;
                                const isApproved = prop.status === 'approved';
                                return (_jsxs("button", { type: "button", className: `${css.lensTab} ${isSelected ? css.lensTabActiveProposal : ''}`, onClick: () => { onSelectLens(prop.id); }, "data-arch-lens": prop.id, children: ["\u2726 ", prop.title, isApproved && (_jsx("span", { className: css.lensApprovedBadge, children: remainingCount === 0
                                                ? `✓ ${t('evolve.convergedBadge')}`
                                                : `${t('evolve.approvedBadge')} · ${remainingCount} ${t('evolve.remainingDiagrams')}` }))] }, prop.id));
                            })] }), _jsxs("div", { className: css.lensActions, children: [activeProposal !== null && activeProposal.status !== 'approved' && !adoptConfirming && !discardConfirming && (_jsxs("button", { type: "button", className: `${css.btn} ${css.btnAdopt}`, onClick: () => { setAdoptConfirming(true); }, disabled: busyProposalAction, "data-arch-approve-btn": true, children: ["\u2713 ", t('evolve.approve')] })), activeProposal !== null && activeProposal.status !== 'approved' && adoptConfirming && (_jsxs("span", { className: css.confirmGroup, children: [_jsx("span", { children: t('evolve.approveConfirm') }), _jsx("button", { type: "button", className: `${css.miniBtn} ${css.btnAdopt}`, onClick: onConfirmApproveProposal, disabled: busyProposalAction, "data-arch-approve-confirm": true, children: t('evolve.approveConfirmYes') }), _jsx("button", { type: "button", className: css.miniBtn, onClick: () => { setAdoptConfirming(false); }, children: "\u00D7" })] })), activeProposal !== null && activeProposal.status === 'approved' && !discardConfirming && (() => {
                                const remainingCount = activeProposal.modifiedDiagrams.length
                                    + activeProposal.addedDiagrams.length
                                    + activeProposal.deletedDiagrams.length;
                                if (remainingCount === 0) {
                                    return (_jsxs("button", { type: "button", className: `${css.btn} ${css.btnAdopt}`, onClick: () => { onDiscardProposal(activeProposal.id, proposalEndAction(activeProposal) === 'archive'); }, disabled: busyProposalAction, "data-arch-archive-btn": true, children: ["\u2713 ", t('evolve.archive')] }));
                                }
                                return (_jsx("button", { type: "button", className: `${css.btn} ${css.miniBtnDanger}`, onClick: () => { setDiscardConfirming(true); }, disabled: busyProposalAction, "data-arch-discard-btn": true, children: t('evolve.endEvolution') }));
                            })(), (activeProposal === null || activeProposal.status !== 'approved') && !discardConfirming && !adoptConfirming && (_jsx("button", { type: "button", className: `${css.btn} ${css.miniBtnDanger}`, onClick: () => { setDiscardConfirming(true); }, disabled: busyProposalAction, "data-arch-discard-btn": true, children: t('evolve.discard') })), discardConfirming && (_jsxs("span", { className: css.confirmGroup, children: [_jsx("span", { children: activeProposal?.status === 'approved'
                                            ? t('evolve.endEvolutionConfirm')
                                            : t('evolve.discardConfirm') }), activeProposal !== null && proposals.length > 1 && (_jsx("button", { type: "button", className: `${css.miniBtn} ${css.miniBtnDanger}`, onClick: () => { onDiscardProposal(activeProposal.id, proposalEndAction(activeProposal) === 'archive'); }, disabled: busyProposalAction, children: t('evolve.discardOne') })), _jsx("button", { type: "button", className: `${css.miniBtn} ${css.miniBtnDanger}`, onClick: () => { onDiscardProposal(undefined, proposalEndAction(activeProposal) === 'archive'); }, disabled: busyProposalAction, "data-arch-discard-confirm": true, children: t('evolve.discardAll') }), _jsx("button", { type: "button", className: css.miniBtn, onClick: () => { setDiscardConfirming(false); }, children: "\u00D7" })] }))] })] })), activeProposal !== null && (_jsxs("div", { className: css.decisionStrip, "data-arch-decision-strip": true, children: [_jsxs("button", { type: "button", className: css.decisionSummaryRow, onClick: () => { setDecisionExpanded(v => !v); }, "data-arch-decision-toggle": true, children: [_jsxs("div", { className: css.decisionSummaryLeft, children: [activeProposal.status === 'approved' && (_jsx("span", { className: css.lensApprovedBadge, children: (activeProposal.modifiedDiagrams.length + activeProposal.addedDiagrams.length + activeProposal.deletedDiagrams.length) === 0
                                            ? `✓ ${t('evolve.convergedBadge')}`
                                            : t('evolve.approvedBadge') })), _jsx("span", { className: css.strategyBadge, children: activeProposal.strategy === 'localize'
                                            ? t('evolve.strategy.localize')
                                            : activeProposal.strategy === 'refine-and-shift'
                                                ? t('evolve.strategy.refineAndShift')
                                                : t('evolve.strategy.modelShift') }), _jsx("span", { className: css.decisionSummaryText, children: activeProposal.summary || activeProposal.title })] }), _jsxs("div", { className: css.decisionMetrics, children: [activeProposal.complexity.eliminatedAccidental.length > 0 && (_jsxs("span", { className: css.metricPillAccidental, children: [t('evolve.summaryEliminated'), " \u00D7", activeProposal.complexity.eliminatedAccidental.length] })), activeProposal.complexity.localizedEssential.length > 0 && (_jsxs("span", { className: css.metricPillCore, children: [t('evolve.summaryLocalized'), " \u00D7", activeProposal.complexity.localizedEssential.length] })), activeProposal.edgeDecisions.length > 0 && (_jsxs("span", { className: css.metricPillEdge, children: [t('evolve.summaryEdges'), " \u00D7", activeProposal.edgeDecisions.length] })), _jsx("span", { children: decisionExpanded ? '▴' : '▾' })] })] }), decisionExpanded && (_jsxs("div", { className: css.decisionBody, children: [_jsxs("div", { className: css.ledgerGrid, children: [_jsxs("div", { className: css.ledgerCol, children: [_jsx("div", { className: css.ledgerColTitle, children: t('evolve.ledger.eliminated') }), activeProposal.complexity.eliminatedAccidental.length > 0 ? (_jsx("ul", { className: css.ledgerList, children: activeProposal.complexity.eliminatedAccidental.map((item, i) => (_jsx("li", { children: item }, i))) })) : (_jsx("span", { className: css.edgeCostLine, children: "\u2014" }))] }), _jsxs("div", { className: css.ledgerCol, children: [_jsx("div", { className: css.ledgerColTitle, children: t('evolve.ledger.localized') }), activeProposal.complexity.localizedEssential.length > 0 ? (_jsx("ul", { className: css.ledgerList, children: activeProposal.complexity.localizedEssential.map((item, i) => (_jsx("li", { children: item }, i))) })) : (_jsx("span", { className: css.edgeCostLine, children: "\u2014" }))] }), _jsxs("div", { className: css.ledgerCol, children: [_jsx("div", { className: css.ledgerColTitle, children: t('evolve.ledger.newAbstractions') }), activeProposal.complexity.newAbstractions.length === 0 ? (_jsxs("span", { className: css.ledgerZeroTax, children: ["\u2713 ", t('evolve.ledger.zeroTax')] })) : (_jsx("ul", { className: css.ledgerList, children: activeProposal.complexity.newAbstractions.map((item, i) => (_jsx("li", { children: item }, i))) }))] })] }), activeProposal.edgeDecisions.length > 0 && (_jsxs("div", { className: css.edgeSection, children: [_jsx("div", { className: css.edgeSectionTitle, children: t('evolve.ledger.edgeTitle') }), activeProposal.edgeDecisions.map(edge => (_jsxs("div", { className: css.edgeRow, "data-arch-edge-id": edge.id, children: [_jsxs("div", { className: css.edgeInfo, children: [_jsxs("div", { className: css.edgeRuleLine, children: [_jsx("span", { children: edge.rule }), edge.diagram.length > 0 && (_jsxs("button", { type: "button", className: css.linkBtn, onClick: () => { onLocateEdgeDecision(edge); }, children: ["\u2197 ", t('evolve.ledger.jumpTo'), edge.targets.length > 0 ? ` @${edge.targets.join(',')}` : ''] }))] }), edge.cost.length > 0 && (_jsxs("div", { className: css.edgeCostLine, children: [t('evolve.ledger.edgeCost'), edge.cost] }))] }), _jsx("div", { className: css.verdictGroup, children: [
                                                    ['keep', 'evolve.verdict.keep', css.verdictKeep],
                                                    ['cut', 'evolve.verdict.cut', css.verdictCut],
                                                    ['discuss', 'evolve.verdict.discuss', css.verdictDiscuss],
                                                ].map(([vKey, lKey, activeCls]) => (_jsx("button", { type: "button", className: `${css.verdictBtn} ${edge.verdict === vKey ? (activeCls ?? '') : ''}`, onClick: () => { onSetEdgeVerdict(edge.id, vKey); }, disabled: updatingEdgeId === edge.id, children: t(lKey) }, vKey))) })] }, edge.id)))] })), _jsx("div", { className: css.decisionFooter, children: _jsx("button", { type: "button", className: `${css.btn} ${css.btnPrimary}`, onClick: onSendProposalFeedback, "data-arch-send-feedback": true, children: t('evolve.sendFeedback') }) })] }))] }))] }));
}
//# sourceMappingURL=EvolutionLens.js.map
/**
 * EvolutionLens: candidate graph/coverage/complexity ledger, edge verdicts,
 * diff/approval/archive controls and the evolution launch drawer. Actions are
 * submitted through BoardClient; evolution/feedback/handoff prompts are sent
 * through SessionBridge.
 * @module dsh-harness-arch-model-bundle/ui/EvolutionLens
 */

import { useState, type ReactNode } from 'react'
import type { EvolveLever } from './evolve-prompts.ts'
import type { ArchAnnotation, ArchProposalSummary } from './types.ts'
import type { ArchModelLocaleKey } from './locales.ts'
import { proposalEndAction } from './BoardClient.ts'
import css from './ArchWebView.module.css'

type ArchTranslate = (key: ArchModelLocaleKey) => string

export interface EvolutionLensState {
  readonly decisionExpanded: boolean
  readonly setDecisionExpanded: (updater: boolean | ((prev: boolean) => boolean)) => void
  readonly evolveDrawerOpen: boolean
  readonly setEvolveDrawerOpen: (open: boolean | ((prev: boolean) => boolean)) => void
  readonly evolveScopes: readonly string[]
  readonly setEvolveScopes: (scopes: readonly string[] | ((prev: readonly string[]) => readonly string[])) => void
  readonly evolveLever: EvolveLever
  readonly setEvolveLever: (lever: EvolveLever) => void
  readonly evolveIntuition: string
  readonly setEvolveIntuition: (value: string) => void
  readonly adoptConfirming: boolean
  readonly setAdoptConfirming: (value: boolean) => void
  readonly discardConfirming: boolean
  readonly setDiscardConfirming: (value: boolean) => void
  readonly busyProposalAction: boolean
  readonly setBusyProposalAction: (value: boolean) => void
  readonly updatingEdgeId: string | null
  readonly setUpdatingEdgeId: (id: string | null) => void
}

export function useEvolutionLensState(): EvolutionLensState {
  const [decisionExpanded, setDecisionExpanded] = useState(false)
  const [evolveDrawerOpen, setEvolveDrawerOpen] = useState(false)
  const [evolveScopes, setEvolveScopes] = useState<readonly string[]>([])
  const [evolveLever, setEvolveLever] = useState<EvolveLever>('question-edge')
  const [evolveIntuition, setEvolveIntuition] = useState('')
  const [adoptConfirming, setAdoptConfirming] = useState(false)
  const [discardConfirming, setDiscardConfirming] = useState(false)
  const [busyProposalAction, setBusyProposalAction] = useState(false)
  const [updatingEdgeId, setUpdatingEdgeId] = useState<string | null>(null)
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
  }
}

export interface EvolutionLensProps {
  readonly t: ArchTranslate
  readonly lens: EvolutionLensState
  readonly activeProposalId: string | null
  readonly activeProposal: ArchProposalSummary | null
  readonly proposals: readonly ArchProposalSummary[]
  readonly scopeChoices: readonly string[]
  readonly humanAnnotations: readonly ArchAnnotation[]
  readonly onToggleEvolveScope: (scope: string) => void
  readonly onLaunchEvolution: () => void
  readonly onSelectLens: (proposalId: string | null) => void
  readonly onConfirmApproveProposal: () => void
  readonly onDiscardProposal: (proposalId: string | undefined, archive: boolean) => void
  readonly onLocateEdgeDecision: (edge: ArchProposalSummary['edgeDecisions'][number]) => void
  readonly onSetEdgeVerdict: (edgeId: string, verdict: 'keep' | 'cut' | 'discuss') => void
  readonly onSendProposalFeedback: () => void
}

export function EvolutionLens(props: EvolutionLensProps): ReactNode {
  const {
    t,
    lens,
    activeProposalId,
    activeProposal,
    proposals,
    scopeChoices,
    humanAnnotations,
    onToggleEvolveScope,
    onLaunchEvolution,
    onSelectLens,
    onConfirmApproveProposal,
    onDiscardProposal,
    onLocateEdgeDecision,
    onSetEdgeVerdict,
    onSendProposalFeedback,
  } = props
  const {
    decisionExpanded,
    setDecisionExpanded,
    evolveDrawerOpen,
    setEvolveDrawerOpen,
    evolveScopes,
    evolveLever,
    setEvolveLever,
    evolveIntuition,
    setEvolveIntuition,
    adoptConfirming,
    setAdoptConfirming,
    discardConfirming,
    setDiscardConfirming,
    busyProposalAction,
    updatingEdgeId,
  } = lens
  return (
    <>
      {evolveDrawerOpen && (
        <div className={css.evolveDrawer} data-arch-evolve-drawer>
          <div className={css.evolveDrawerHeader}>
            <span className={css.evolveDrawerTitle}>✦ {t('evolve.drawerTitle')}</span>
            {humanAnnotations.length > 0 && (
              <span className={css.evolveHintBadge}>
                {t('evolve.humanHintsCount')}{humanAnnotations.length}
              </span>
            )}
          </div>
          {scopeChoices.length > 0 && (
            <div className={css.evolveFieldRow}>
              <span className={css.evolveFieldLabel}>{t('evolve.scopeLabel')}</span>
              <div className={css.evolveScopeChips}>
                {scopeChoices.map((sc) => {
                  const active = evolveScopes.includes(sc)
                  return (
                    <button
                      key={sc}
                      type="button"
                      className={`${css.evolveScopeChip} ${active ? css.evolveScopeChipActive : ''}`}
                      onClick={() => { onToggleEvolveScope(sc) }}
                    >
                      {active ? '✓ ' : ''}.arch/{sc}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
          <div className={css.evolveFieldRow}>
            <span className={css.evolveFieldLabel}>{t('evolve.leverLabel')}</span>
            <div className={css.evolveLeverPills}>
              {([
                ['localize', 'evolve.lever.localize'],
                ['question-edge', 'evolve.lever.questionEdge'],
                ['paradigm', 'evolve.lever.paradigm'],
              ] as const).map(([leverKey, localeKey]) => (
                <button
                  key={leverKey}
                  type="button"
                  className={`${css.evolveLeverPill} ${evolveLever === leverKey ? css.evolveLeverPillActive : ''}`}
                  onClick={() => { setEvolveLever(leverKey) }}
                >
                  {t(localeKey)}
                </button>
              ))}
            </div>
          </div>
          <div className={css.composerRow}>
            <input
              type="text"
              className={css.composerInput}
              value={evolveIntuition}
              onChange={(e) => { setEvolveIntuition(e.target.value) }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  onLaunchEvolution()
                } else if (e.key === 'Escape') {
                  setEvolveDrawerOpen(false)
                }
              }}
              placeholder={t('evolve.intuitionPlaceholder')}
            />
            <button
              type="button"
              className={`${css.btn} ${css.btnPrimary}`}
              onClick={onLaunchEvolution}
            >
              {t('evolve.launch')}
            </button>
            <button
              type="button"
              className={css.btn}
              onClick={() => { setEvolveDrawerOpen(false) }}
            >
              {t('evolve.close')}
            </button>
          </div>
        </div>
      )}

      {proposals.length > 0 && (
        <div className={css.lensBar} data-arch-lens-bar>
          <div className={css.lensTabs}>
            <button
              type="button"
              className={`${css.lensTab} ${activeProposalId === null ? css.lensTabActiveCurrent : ''}`}
              onClick={() => { onSelectLens(null) }}
              data-arch-lens="current"
            >
              ● {t('evolve.lens.current')}
            </button>
            {proposals.map((prop) => {
              const isSelected = activeProposalId === prop.id
              const remainingCount = prop.modifiedDiagrams.length + prop.addedDiagrams.length + prop.deletedDiagrams.length
              const isApproved = prop.status === 'approved'
              return (
                <button
                  key={prop.id}
                  type="button"
                  className={`${css.lensTab} ${isSelected ? css.lensTabActiveProposal : ''}`}
                  onClick={() => { onSelectLens(prop.id) }}
                  data-arch-lens={prop.id}
                >
                  ✦ {prop.title}
                  {isApproved && (
                    <span className={css.lensApprovedBadge}>
                      {remainingCount === 0
                        ? `✓ ${t('evolve.convergedBadge')}`
                        : `${t('evolve.approvedBadge')} · ${remainingCount} ${t('evolve.remainingDiagrams')}`}
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          <div className={css.lensActions}>
            {activeProposal !== null && activeProposal.status !== 'approved' && !adoptConfirming && !discardConfirming && (
              <button
                type="button"
                className={`${css.btn} ${css.btnAdopt}`}
                onClick={() => { setAdoptConfirming(true) }}
                disabled={busyProposalAction}
                data-arch-approve-btn
              >
                ✓ {t('evolve.approve')}
              </button>
            )}

            {activeProposal !== null && activeProposal.status !== 'approved' && adoptConfirming && (
              <span className={css.confirmGroup}>
                <span>{t('evolve.approveConfirm')}</span>
                <button
                  type="button"
                  className={`${css.miniBtn} ${css.btnAdopt}`}
                  onClick={onConfirmApproveProposal}
                  disabled={busyProposalAction}
                  data-arch-approve-confirm
                >
                  {t('evolve.approveConfirmYes')}
                </button>
                <button
                  type="button"
                  className={css.miniBtn}
                  onClick={() => { setAdoptConfirming(false) }}
                >
                  ×
                </button>
              </span>
            )}

            {activeProposal !== null && activeProposal.status === 'approved' && !discardConfirming && (() => {
              const remainingCount = activeProposal.modifiedDiagrams.length
                + activeProposal.addedDiagrams.length
                + activeProposal.deletedDiagrams.length
              if (remainingCount === 0) {
                return (
                  <button
                    type="button"
                    className={`${css.btn} ${css.btnAdopt}`}
                    onClick={() => { onDiscardProposal(activeProposal.id, proposalEndAction(activeProposal) === 'archive') }}
                    disabled={busyProposalAction}
                    data-arch-archive-btn
                  >
                    ✓ {t('evolve.archive')}
                  </button>
                )
              }
              return (
                <button
                  type="button"
                  className={`${css.btn} ${css.miniBtnDanger}`}
                  onClick={() => { setDiscardConfirming(true) }}
                  disabled={busyProposalAction}
                  data-arch-discard-btn
                >
                  {t('evolve.endEvolution')}
                </button>
              )
            })()}

            {(activeProposal === null || activeProposal.status !== 'approved') && !discardConfirming && !adoptConfirming && (
              <button
                type="button"
                className={`${css.btn} ${css.miniBtnDanger}`}
                onClick={() => { setDiscardConfirming(true) }}
                disabled={busyProposalAction}
                data-arch-discard-btn
              >
                {t('evolve.discard')}
              </button>
            )}

            {discardConfirming && (
              <span className={css.confirmGroup}>
                <span>
                  {activeProposal?.status === 'approved'
                    ? t('evolve.endEvolutionConfirm')
                    : t('evolve.discardConfirm')}
                </span>
                {activeProposal !== null && proposals.length > 1 && (
                  <button
                    type="button"
                    className={`${css.miniBtn} ${css.miniBtnDanger}`}
                    onClick={() => { onDiscardProposal(activeProposal.id, proposalEndAction(activeProposal) === 'archive') }}
                    disabled={busyProposalAction}
                  >
                    {t('evolve.discardOne')}
                  </button>
                )}
                <button
                  type="button"
                  className={`${css.miniBtn} ${css.miniBtnDanger}`}
                  onClick={() => { onDiscardProposal(undefined, proposalEndAction(activeProposal) === 'archive') }}
                  disabled={busyProposalAction}
                  data-arch-discard-confirm
                >
                  {t('evolve.discardAll')}
                </button>
                <button
                  type="button"
                  className={css.miniBtn}
                  onClick={() => { setDiscardConfirming(false) }}
                >
                  ×
                </button>
              </span>
            )}
          </div>
        </div>
      )}

      {activeProposal !== null && (
        <div className={css.decisionStrip} data-arch-decision-strip>
          <button
            type="button"
            className={css.decisionSummaryRow}
            onClick={() => { setDecisionExpanded(v => !v) }}
            data-arch-decision-toggle
          >
            <div className={css.decisionSummaryLeft}>
              {activeProposal.status === 'approved' && (
                <span className={css.lensApprovedBadge}>
                  {(activeProposal.modifiedDiagrams.length + activeProposal.addedDiagrams.length + activeProposal.deletedDiagrams.length) === 0
                    ? `✓ ${t('evolve.convergedBadge')}`
                    : t('evolve.approvedBadge')}
                </span>
              )}
              <span className={css.strategyBadge}>
                {activeProposal.strategy === 'localize'
                  ? t('evolve.strategy.localize')
                  : activeProposal.strategy === 'refine-and-shift'
                    ? t('evolve.strategy.refineAndShift')
                    : t('evolve.strategy.modelShift')}
              </span>
              <span className={css.decisionSummaryText}>
                {activeProposal.summary || activeProposal.title}
              </span>
            </div>
            <div className={css.decisionMetrics}>
              {activeProposal.complexity.eliminatedAccidental.length > 0 && (
                <span className={css.metricPillAccidental}>
                  {t('evolve.summaryEliminated')} ×{activeProposal.complexity.eliminatedAccidental.length}
                </span>
              )}
              {activeProposal.complexity.localizedEssential.length > 0 && (
                <span className={css.metricPillCore}>
                  {t('evolve.summaryLocalized')} ×{activeProposal.complexity.localizedEssential.length}
                </span>
              )}
              {activeProposal.edgeDecisions.length > 0 && (
                <span className={css.metricPillEdge}>
                  {t('evolve.summaryEdges')} ×{activeProposal.edgeDecisions.length}
                </span>
              )}
              <span>{decisionExpanded ? '▴' : '▾'}</span>
            </div>
          </button>

          {decisionExpanded && (
            <div className={css.decisionBody}>
              <div className={css.ledgerGrid}>
                <div className={css.ledgerCol}>
                  <div className={css.ledgerColTitle}>{t('evolve.ledger.eliminated')}</div>
                  {activeProposal.complexity.eliminatedAccidental.length > 0 ? (
                    <ul className={css.ledgerList}>
                      {activeProposal.complexity.eliminatedAccidental.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  ) : (
                    <span className={css.edgeCostLine}>—</span>
                  )}
                </div>
                <div className={css.ledgerCol}>
                  <div className={css.ledgerColTitle}>{t('evolve.ledger.localized')}</div>
                  {activeProposal.complexity.localizedEssential.length > 0 ? (
                    <ul className={css.ledgerList}>
                      {activeProposal.complexity.localizedEssential.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  ) : (
                    <span className={css.edgeCostLine}>—</span>
                  )}
                </div>
                <div className={css.ledgerCol}>
                  <div className={css.ledgerColTitle}>{t('evolve.ledger.newAbstractions')}</div>
                  {activeProposal.complexity.newAbstractions.length === 0 ? (
                    <span className={css.ledgerZeroTax}>✓ {t('evolve.ledger.zeroTax')}</span>
                  ) : (
                    <ul className={css.ledgerList}>
                      {activeProposal.complexity.newAbstractions.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {activeProposal.edgeDecisions.length > 0 && (
                <div className={css.edgeSection}>
                  <div className={css.edgeSectionTitle}>{t('evolve.ledger.edgeTitle')}</div>
                  {activeProposal.edgeDecisions.map(edge => (
                    <div key={edge.id} className={css.edgeRow} data-arch-edge-id={edge.id}>
                      <div className={css.edgeInfo}>
                        <div className={css.edgeRuleLine}>
                          <span>{edge.rule}</span>
                          {edge.diagram.length > 0 && (
                            <button
                              type="button"
                              className={css.linkBtn}
                              onClick={() => { onLocateEdgeDecision(edge) }}
                            >
                              ↗ {t('evolve.ledger.jumpTo')}
                              {edge.targets.length > 0 ? ` @${edge.targets.join(',')}` : ''}
                            </button>
                          )}
                        </div>
                        {edge.cost.length > 0 && (
                          <div className={css.edgeCostLine}>
                            {t('evolve.ledger.edgeCost')}{edge.cost}
                          </div>
                        )}
                      </div>
                      <div className={css.verdictGroup}>
                        {([
                          ['keep', 'evolve.verdict.keep', css.verdictKeep],
                          ['cut', 'evolve.verdict.cut', css.verdictCut],
                          ['discuss', 'evolve.verdict.discuss', css.verdictDiscuss],
                        ] as const).map(([vKey, lKey, activeCls]) => (
                          <button
                            key={vKey}
                            type="button"
                            className={`${css.verdictBtn} ${edge.verdict === vKey ? (activeCls ?? '') : ''}`}
                            onClick={() => { onSetEdgeVerdict(edge.id, vKey) }}
                            disabled={updatingEdgeId === edge.id}
                          >
                            {t(lKey)}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className={css.decisionFooter}>
                <button
                  type="button"
                  className={`${css.btn} ${css.btnPrimary}`}
                  onClick={onSendProposalFeedback}
                  data-arch-send-feedback
                >
                  {t('evolve.sendFeedback')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  )
}

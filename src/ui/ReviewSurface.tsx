/**
 * ReviewSurface: owns review filter/draft/selection/popover state and renders
 * the annotation composer, anchored thread popover and review panel. Annotation
 * actions are delegated to BoardClient; SessionBridge sends diagram-note
 * summaries. Success replaces the current diagram and refreshes the tree;
 * failures keep the current diagram, annotations and drafts intact.
 * @module dsh-harness-arch-model-bundle/ui/ReviewSurface
 */

import {
  useCallback,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { ANNOTATION_KINDS, annotationKindClass, formatAuthorBadge } from './view-helpers.ts'
import type { ArchAnnotation, ArchAnnotationKind } from './types.ts'
import type { ArchModelLocaleKey } from './locales.ts'
import type {} from './locales.ts'
import css from './ArchWebView.module.css'

type ArchTranslate = (key: ArchModelLocaleKey) => string

export interface PopoverAnchor {
  readonly annotationId: string
  readonly left: number
  readonly top: number
}

export interface ReviewSurfaceState {
  readonly annotateMode: boolean
  readonly setAnnotateMode: (updater: boolean | ((prev: boolean) => boolean)) => void
  readonly selectedTargets: readonly string[]
  readonly setSelectedTargets: (targets: readonly string[] | ((prev: readonly string[]) => readonly string[])) => void
  readonly draftKind: ArchAnnotationKind
  readonly setDraftKind: (kind: ArchAnnotationKind) => void
  readonly draftMessage: string
  readonly setDraftMessage: (value: string) => void
  readonly savingAnnotation: boolean
  readonly setSavingAnnotation: (value: boolean) => void
  readonly reviewPanelOpen: boolean
  readonly setReviewPanelOpen: (value: boolean | ((prev: boolean) => boolean)) => void
  readonly showResolved: boolean
  readonly setShowResolved: (value: boolean) => void
  readonly activeAnnotationId: string | null
  readonly setActiveAnnotationId: (id: string | null) => void
  readonly popoverState: PopoverAnchor | null
  readonly setPopoverState: (state: PopoverAnchor | null) => void
  readonly replyDraftById: Readonly<Record<string, string>>
  readonly setReplyDraftById: (updater: (prev: Readonly<Record<string, string>>) => Readonly<Record<string, string>>) => void
  readonly replyingId: string | null
  readonly setReplyingId: (id: string | null) => void
  readonly expandedReplyBoxId: string | null
  readonly setExpandedReplyBoxId: (updater: string | null | ((prev: string | null) => string | null)) => void
  readonly draftInputRef: RefObject<HTMLInputElement | null>
  /** Clear drafts, selections and popover after an annotation action succeeds. */
  readonly clearAfterSuccess: () => void
  readonly reset: () => void
}

export function useReviewSurfaceState(): ReviewSurfaceState {
  const [annotateMode, setAnnotateMode] = useState(false)
  const [selectedTargets, setSelectedTargets] = useState<readonly string[]>([])
  const [draftKind, setDraftKind] = useState<ArchAnnotationKind>('design')
  const [draftMessage, setDraftMessage] = useState('')
  const [savingAnnotation, setSavingAnnotation] = useState(false)
  const [reviewPanelOpen, setReviewPanelOpen] = useState(false)
  const [showResolved, setShowResolved] = useState(false)
  const [activeAnnotationId, setActiveAnnotationId] = useState<string | null>(null)
  const [popoverState, setPopoverState] = useState<PopoverAnchor | null>(null)
  const [replyDraftById, setReplyDraftById] = useState<Readonly<Record<string, string>>>({})
  const [replyingId, setReplyingId] = useState<string | null>(null)
  const [expandedReplyBoxId, setExpandedReplyBoxId] = useState<string | null>(null)
  const draftInputRef = useRef<HTMLInputElement | null>(null)

  const reset = useCallback((): void => {
    setAnnotateMode(false)
    setSelectedTargets([])
    setActiveAnnotationId(null)
    setPopoverState(null)
  }, [])

  const clearAfterSuccess = useCallback((): void => {
    setDraftMessage('')
    setSelectedTargets([])
    setActiveAnnotationId(null)
    setPopoverState(null)
    setReplyDraftById(() => ({}))
    setExpandedReplyBoxId(null)
    setReplyingId(null)
  }, [])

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
  }
}

export interface ComposerProps {
  readonly variant: 'composer'
  readonly t: ArchTranslate
  readonly kindLabels: Record<ArchAnnotationKind, string>
  readonly selectedTargets: readonly string[]
  readonly draftKind: ArchAnnotationKind
  readonly draftMessage: string
  readonly savingAnnotation: boolean
  readonly draftInputRef: RefObject<HTMLInputElement | null>
  readonly onToggleTarget: (target: string) => void
  readonly onClearTargets: () => void
  readonly onDraftKindChange: (kind: ArchAnnotationKind) => void
  readonly onDraftMessageChange: (value: string) => void
  readonly onDraftKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void
  readonly onSave: () => void
  readonly onCancel: () => void
}

export interface PopoverProps {
  readonly variant: 'popover'
  readonly t: ArchTranslate
  readonly kindLabels: Record<ArchAnnotationKind, string>
  readonly authorLabels: { readonly human: string; readonly ai: string }
  readonly popoverState: PopoverAnchor
  readonly annotation: ArchAnnotation
  readonly replyDraftById: Readonly<Record<string, string>>
  readonly replyingId: string | null
  readonly onClose: () => void
  readonly onReplyDraftChange: (id: string, value: string) => void
  readonly onSendReply: (id: string) => void
  readonly onToggleStatus: (annotation: ArchAnnotation) => void
  readonly onDelete: (id: string) => void
}

export interface PanelProps {
  readonly variant: 'panel'
  readonly t: ArchTranslate
  readonly kindLabels: Record<ArchAnnotationKind, string>
  readonly authorLabels: { readonly human: string; readonly ai: string }
  readonly openAnnotations: readonly ArchAnnotation[]
  readonly resolvedAnnotations: readonly ArchAnnotation[]
  readonly visibleAnnotations: readonly ArchAnnotation[]
  readonly humanAnnotations: readonly ArchAnnotation[]
  readonly showResolved: boolean
  readonly activeAnnotationId: string | null
  readonly expandedReplyBoxId: string | null
  readonly replyDraftById: Readonly<Record<string, string>>
  readonly replyingId: string | null
  readonly onClose: () => void
  readonly onShowResolved: (value: boolean) => void
  readonly onSendDiagramNotes: () => void
  readonly onClearResolved: () => void
  readonly onFocusAnnotation: (annotation: ArchAnnotation, openPopover?: boolean) => void
  readonly onReplyDraftChange: (id: string, value: string) => void
  readonly onSendReply: (id: string) => void
  readonly onToggleReplyBox: (id: string) => void
  readonly onToggleStatus: (annotation: ArchAnnotation) => void
  readonly onDelete: (id: string) => void
}

export type ReviewSurfaceProps = ComposerProps | PopoverProps | PanelProps

export function ReviewSurface(props: ReviewSurfaceProps): ReactNode {
  if (props.variant === 'composer') return <ReviewComposer {...props} />
  if (props.variant === 'popover') return <ReviewPopover {...props} />
  return <ReviewPanel {...props} />
}

function ReviewComposer(props: ComposerProps): ReactNode {
  const {
    t,
    kindLabels,
    selectedTargets,
    draftKind,
    draftMessage,
    savingAnnotation,
    draftInputRef,
    onToggleTarget,
    onClearTargets,
    onDraftKindChange,
    onDraftMessageChange,
    onDraftKeyDown,
    onSave,
    onCancel,
  } = props
  return (
    <div className={css.composerBar} data-arch-annotate-composer>
      <div className={css.composerRow}>
        <div className={css.composerTargets}>
          {selectedTargets.length === 0 ? (
            <span className={css.targetChipDiagram}>@{t('review.wholeDiagram')}</span>
          ) : (
            selectedTargets.map(tok => (
              <button
                key={tok}
                type="button"
                className={css.targetChip}
                onClick={() => { onToggleTarget(tok) }}
                title={tok}
              >
                @{tok} ×
              </button>
            ))
          )}
          {selectedTargets.length > 0 && (
            <button
              type="button"
              className={css.linkBtn}
              onClick={onClearTargets}
            >
              {t('review.wholeDiagram')}
            </button>
          )}
          <span className={css.composerHint}>{t('review.composerHint')}</span>
        </div>
        <div className={css.kindPills}>
          {ANNOTATION_KINDS.map(kind => (
            <button
              key={kind}
              type="button"
              className={`${css.kindPill} ${annotationKindClass(kind)} ${draftKind === kind ? css.kindPillActive : ''}`}
              onClick={() => { onDraftKindChange(kind) }}
            >
              {kindLabels[kind]}
            </button>
          ))}
        </div>
      </div>
      <div className={css.composerRow}>
        <input
          ref={draftInputRef}
          type="text"
          className={css.composerInput}
          value={draftMessage}
          onChange={e => { onDraftMessageChange(e.target.value) }}
          onKeyDown={onDraftKeyDown}
          placeholder={t('review.placeholder')}
          disabled={savingAnnotation}
        />
        <button
          type="button"
          className={`${css.btn} ${css.btnPrimary}`}
          onClick={onSave}
          disabled={savingAnnotation || draftMessage.trim().length === 0}
        >
          {t('review.save')}
        </button>
        <button
          type="button"
          className={css.btn}
          onClick={onCancel}
        >
          {t('review.cancel')}
        </button>
      </div>
    </div>
  )
}

function ReviewPopover(props: PopoverProps): ReactNode {
  const {
    t,
    kindLabels,
    authorLabels,
    popoverState,
    annotation,
    replyDraftById,
    replyingId,
    onClose,
    onReplyDraftChange,
    onSendReply,
    onToggleStatus,
    onDelete,
  } = props
  const authorBadge = formatAuthorBadge(annotation.author, authorLabels)
  return (
    <div
      className={css.threadPopover}
      style={{ left: `${popoverState.left}px`, top: `${popoverState.top}px` }}
      onClick={e => { e.stopPropagation() }}
      data-arch-thread-popover
    >
      <div className={css.popoverHeader}>
        <div className={css.reviewItemMeta}>
          <span className={`${css.reviewKindPill} ${annotationKindClass(annotation.kind)}`}>
            {kindLabels[annotation.kind]}
          </span>
          <span className={`${css.reviewAuthorPill} ${authorBadge.isHuman ? css.authorHuman : css.authorAi}`}>
            {authorBadge.label}
          </span>
          {annotation.targets.map(tok => (
            <span key={tok} className={css.reviewTargetPill}>
              @{tok.toLowerCase() === 'diagram' ? t('review.wholeDiagram') : tok}
            </span>
          ))}
        </div>
        <button
          type="button"
          className={css.popoverCloseBtn}
          onClick={onClose}
          title="Close"
        >
          ×
        </button>
      </div>

      <div className={css.popoverBody}>
        <div className={css.reviewMessage}>{annotation.message}</div>
        {annotation.replies.length > 0 && (
          <div className={css.replyList}>
            {annotation.replies.map((rep, rIdx) => {
              const repAuthor = formatAuthorBadge(rep.author, authorLabels)
              return (
                <div key={`${rep.line}-${rIdx}`} className={css.replyItem}>
                  <span className={`${css.reviewAuthorPill} ${repAuthor.isHuman ? css.authorHuman : css.authorAi}`}>
                    {repAuthor.label}
                  </span>
                  <span className={css.replyText}>{rep.message}</span>
                </div>
              )
            })}
          </div>
        )}
      </div>

      <div className={css.popoverFooter}>
        <div className={css.replyInputRow}>
          <input
            type="text"
            className={css.replyInput}
            value={replyDraftById[annotation.id] ?? ''}
            onChange={(e) => { onReplyDraftChange(annotation.id, e.target.value) }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                onSendReply(annotation.id)
              } else if (e.key === 'Escape') {
                onClose()
              }
            }}
            placeholder={t('review.replyPlaceholder')}
            disabled={replyingId === annotation.id}
          />
          <button
            type="button"
            className={`${css.miniBtn} ${css.btnPrimary}`}
            onClick={() => { onSendReply(annotation.id) }}
            disabled={replyingId === annotation.id || (replyDraftById[annotation.id] ?? '').trim().length === 0}
          >
            {t('review.reply')}
          </button>
        </div>
        <div className={css.popoverActionRow}>
          <button
            type="button"
            className={css.miniBtn}
            onClick={() => { onToggleStatus(annotation) }}
          >
            {annotation.status === 'resolved' ? t('review.reopen') : t('review.resolve')}
          </button>
          <button
            type="button"
            className={`${css.miniBtn} ${css.miniBtnDanger}`}
            onClick={() => { onDelete(annotation.id) }}
          >
            {t('review.delete')}
          </button>
        </div>
      </div>
    </div>
  )
}

function ReviewPanel(props: PanelProps): ReactNode {
  const {
    t,
    kindLabels,
    authorLabels,
    openAnnotations,
    resolvedAnnotations,
    visibleAnnotations,
    humanAnnotations,
    showResolved,
    activeAnnotationId,
    expandedReplyBoxId,
    replyDraftById,
    replyingId,
    onClose,
    onShowResolved,
    onSendDiagramNotes,
    onClearResolved,
    onFocusAnnotation,
    onReplyDraftChange,
    onSendReply,
    onToggleReplyBox,
    onToggleStatus,
    onDelete,
  } = props
  return (
    <section className={css.reviewPanel} aria-label={t('review.panelTitle')}>
      <div className={css.reviewPanelHeader}>
        <div className={css.reviewPanelTitleGroup}>
          <span className={css.reviewPanelTitle}>{t('review.panelTitle')}</span>
          <span className={css.reviewSummary}>
            {openAnnotations.length} {t('review.openCount')}
            {resolvedAnnotations.length > 0 ? ` · ${resolvedAnnotations.length} ${t('review.resolvedCount')}` : ''}
          </span>
        </div>
        <div className={css.reviewPanelActions}>
          {humanAnnotations.length > 0 && (
            <button
              type="button"
              className={`${css.btn} ${css.btnEvolve}`}
              onClick={onSendDiagramNotes}
              title={t('review.sendToChatTooltip')}
            >
              ↗ {t('review.sendToChat')}
            </button>
          )}
          <div className={css.segmented}>
            <button
              type="button"
              className={`${css.segBtn} ${!showResolved ? css.segBtnActive : ''}`}
              onClick={() => { onShowResolved(false) }}
            >
              {t('review.filterOpen')}
            </button>
            <button
              type="button"
              className={`${css.segBtn} ${showResolved ? css.segBtnActive : ''}`}
              onClick={() => { onShowResolved(true) }}
            >
              {t('review.filterAll')}
            </button>
          </div>
          {resolvedAnnotations.length > 0 && (
            <button
              type="button"
              className={css.btn}
              onClick={onClearResolved}
            >
              {t('review.clearResolved')}
            </button>
          )}
          <button
            type="button"
            className={css.btn}
            onClick={onClose}
            title="Close"
          >
            ▾
          </button>
        </div>
      </div>

      <div className={css.reviewList}>
        {visibleAnnotations.length === 0 ? (
          <div className={css.reviewEmpty}>{t('review.empty')}</div>
        ) : (
          visibleAnnotations.map((ann, idx) => {
            const isActive = activeAnnotationId === ann.id
            const isResolved = ann.status === 'resolved'
            const authorBadge = formatAuthorBadge(ann.author, authorLabels)
            const showReplyBox = expandedReplyBoxId === ann.id
            return (
              <div
                key={ann.id}
                className={`${css.reviewItem} ${isActive ? css.reviewItemActive : ''} ${isResolved ? css.reviewItemResolved : ''}`}
                onClick={() => { onFocusAnnotation(ann, true) }}
              >
                <span className={`${css.reviewIndex} ${annotationKindClass(ann.kind)}`}>
                  {idx + 1}
                </span>
                <div className={css.reviewItemBody}>
                  <div className={css.reviewItemMeta}>
                    <span className={`${css.reviewKindPill} ${annotationKindClass(ann.kind)}`}>
                      {kindLabels[ann.kind]}
                    </span>
                    <span className={`${css.reviewAuthorPill} ${authorBadge.isHuman ? css.authorHuman : css.authorAi}`}>
                      {authorBadge.label}
                    </span>
                    {ann.targets.map(tok => (
                      <span key={tok} className={css.reviewTargetPill}>
                        @{tok.toLowerCase() === 'diagram' ? t('review.wholeDiagram') : tok}
                      </span>
                    ))}
                    {ann.replies.length > 0 && (
                      <span className={css.replyCountPill}>
                        {ann.replies.length} {t('review.repliesCount')}
                      </span>
                    )}
                  </div>
                  <div className={css.reviewMessage}>{ann.message}</div>
                  {ann.replies.length > 0 && (
                    <div className={css.replyList}>
                      {ann.replies.map((rep, rIdx) => {
                        const repAuthor = formatAuthorBadge(rep.author, authorLabels)
                        return (
                          <div key={`${rep.line}-${rIdx}`} className={css.replyItem}>
                            <span className={`${css.reviewAuthorPill} ${repAuthor.isHuman ? css.authorHuman : css.authorAi}`}>
                              {repAuthor.label}
                            </span>
                            <span className={css.replyText}>{rep.message}</span>
                          </div>
                        )
                      })}
                    </div>
                  )}
                  {showReplyBox && (
                    <div
                      className={css.replyInputRow}
                      onClick={e => { e.stopPropagation() }}
                    >
                      <input
                        type="text"
                        className={css.replyInput}
                        value={replyDraftById[ann.id] ?? ''}
                        onChange={(e) => { onReplyDraftChange(ann.id, e.target.value) }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault()
                            onSendReply(ann.id)
                          } else if (e.key === 'Escape') {
                            onToggleReplyBox(ann.id)
                          }
                        }}
                        placeholder={t('review.replyPlaceholder')}
                        disabled={replyingId === ann.id}
                        autoFocus
                      />
                      <button
                        type="button"
                        className={`${css.miniBtn} ${css.btnPrimary}`}
                        onClick={() => { onSendReply(ann.id) }}
                        disabled={replyingId === ann.id || (replyDraftById[ann.id] ?? '').trim().length === 0}
                      >
                        {t('review.reply')}
                      </button>
                    </div>
                  )}
                </div>
                <div
                  className={css.reviewItemActions}
                  onClick={e => { e.stopPropagation() }}
                >
                  <button
                    type="button"
                    className={css.miniBtn}
                    onClick={() => { onToggleReplyBox(ann.id) }}
                  >
                    {t('review.reply')}
                  </button>
                  <button
                    type="button"
                    className={css.miniBtn}
                    onClick={() => { onToggleStatus(ann) }}
                  >
                    {isResolved ? t('review.reopen') : t('review.resolve')}
                  </button>
                  <button
                    type="button"
                    className={`${css.miniBtn} ${css.miniBtnDanger}`}
                    onClick={() => { onDelete(ann.id) }}
                  >
                    {t('review.delete')}
                  </button>
                </div>
              </div>
            )
          })
        )}
      </div>
    </section>
  )
}

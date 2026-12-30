import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  CircleCheck,
  CornerDownRight,
  MessageSquarePlus,
  RotateCcw,
  Send,
  X,
  UserRound,
  Bot,
} from 'lucide-react'
import type { Diagram, Kind, ProposalState, Review } from '../contracts/view.ts'
import { threadKey } from './Canvas.tsx'
import { context, kindLabels, Select } from './ui.tsx'
import { ReviewActions } from './ReviewActions.tsx'
import { hasPendingWrite, write } from './api.ts'

type Props = {
  d: Diagram
  p: ProposalState | null
  active: string
  showClosed: boolean
  setClosed: (b: boolean) => void
  disabled: boolean
  selection: string[]
  clear: () => void
  focus: (item: Review) => void
  formal: () => void
  perform: (job: () => Promise<unknown>, message: string) => Promise<boolean>
}

export function Reviews({
  d,
  p,
  active,
  showClosed,
  setClosed,
  disabled,
  selection,
  clear,
  focus,
  formal,
  perform,
}: Props) {
  const [manage, setManage] = useState<Review>()
  const [failure, setFailure] = useState(false)
  const [text, setText] = useState('')
  const [kind, setKind] = useState<Kind>('question')
  const [replies, setReplies] = useState<Record<string, string>>({})
  const [reply, setReply] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const [version, setVersion] = useState(d.revision)
  const pending = !!text || !!Object.values(replies).find(Boolean)
  useEffect(() => {
    if (!pending) {
      setVersion(d.revision)
    }
  }, [d.revision, pending])
  useEffect(() => {
    if (active) list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active])
  const stale = version !== d.revision && pending
  const params = { path: d.path, expectedRevision: d.revision, ...context(p) }
  const items = d.reviews.filter((t) => t.status === 'open' || showClosed)
  const addition = {
    ...params,
    kind,
    testFailure: (kind === 'drift' && failure) || undefined,
    author: 'human',
    message: text,
    targets: selection.length ? selection : ['diagram'],
  }
  const retryAdd = hasPendingWrite('review_add', addition)
  const canAdd = text.trim() && !disabled && (!stale || retryAdd)
  async function add() {
    if (!canAdd) return
    if (await perform(() => write('review_add', addition), '批注已保存')) {
      setText('')
      setFailure(false)
      clear()
    }
  }
  return (
    <>
      <div className="review-filter row">
        <span>{d.reviews.filter((t) => t.status === 'open').length} 条待处理</span>
        <label className="row">
          <input type="checkbox" checked={showClosed} onChange={(e) => setClosed(e.target.checked)} />
          显示已解决
        </label>
      </div>
      {showClosed && items.some((t) => t.status === 'resolved' && t.ownerProposalId === (p?.id ?? null)) && (
        <button
          disabled={disabled || stale}
          onClick={() => {
            if (
              window.confirm('仅清理此图当前持有的已解决讨论，保留测试失败记录与受保护的工作项。确认清理？')
            )
              void perform(
                () => write('review_clear_resolved', { ...params, confirmed: true }),
                '已清理可删除的讨论',
              )
          }}
        >
          清理已解决批注
        </button>
      )}
      {manage && (
        <ReviewActions d={d} p={p} thread={manage} perform={perform} close={() => setManage(undefined)} />
      )}
      <div className="discussions" ref={list}>
        {!items.length && (
          <div className="empty">
            <MessageSquarePlus />
            <b>暂无待处理批注</b>
            <span>选择图中节点或直接批注整张图</span>
          </div>
        )}
        {items.map((t) => {
          const key = threadKey(t),
            readOnly = t.ownerProposalId !== (p?.id ?? null)
          const input = { ...params, reviewId: t.id, expectedThreadDigest: t.threadDigest }
          const replyInput = { ...input, message: replies[key] }
          const retryReply = hasPendingWrite('review_reply', replyInput)
          const resolved = t.status === 'resolved'
          return (
            <article key={key} data-active={key === active} onClick={() => focus(t)}>
              <div className="row identity">
                <span className={'avatar ' + (t.author === 'human' ? '' : 'agent')}>
                  {t.author === 'human' ? <UserRound /> : <Bot />}
                </span>
                <b>{t.author === 'human' ? '用户' : t.author}</b>
                <span className={'pill ' + t.kind}>{kindLabels[t.kind]}</span>
                {resolved ? <CircleCheck className="good" /> : <small className="shortid">{t.id}</small>}
              </div>
              <div className="anchors row">
                {t.targets.map((id) => (
                  <code key={id}>{id === 'diagram' ? '整张图' : id}</code>
                ))}
                {readOnly && <small>继承自现状</small>}
              </div>
              <p>{t.message}</p>
              {!!t.unbound.length && <small className="warning">待重新定位 · {t.unbound.join(', ')}</small>}
              {t.replies.map((r, i) => (
                <div className="reply" key={i}>
                  <div className="row">
                    <CornerDownRight />
                    <b>{r.author === 'human' ? '用户' : r.author}</b>
                  </div>
                  {r.message}
                </div>
              ))}
              <footer className="row">
                <button
                  disabled={disabled || stale}
                  onClick={(e) => {
                    e.stopPropagation()
                    setManage(t)
                  }}
                >
                  {readOnly ? '派生问题' : '管理'}
                </button>
                {readOnly ? (
                  <button
                    onClick={(e) => {
                      e.stopPropagation()
                      formal()
                    }}
                  >
                    前往正式图处理 <ArrowRight />
                  </button>
                ) : (
                  <>
                    <button onClick={() => setReply(reply === key ? '' : key)}>回复</button>
                    {resolved ? (
                      <button
                        disabled={disabled}
                        onClick={() =>
                          void perform(
                            () => write('review_reopen', { ...input, confirmed: true }),
                            '已重新打开',
                          )
                        }
                      >
                        <RotateCcw />
                        重开
                      </button>
                    ) : (
                      !(p?.governance === 'strict' && t.kind === 'impl') && (
                        <button
                          disabled={
                            disabled || stale || (t.testFailure && t.replies.length <= (t.rerunAfter ?? 0))
                          }
                          title={t.testFailure ? '先回复复跑结果再确认' : undefined}
                          onClick={() =>
                            void perform(
                              () =>
                                write('review_resolve', {
                                  ...input,
                                  rerunPassed: t.testFailure || undefined,
                                }),
                              '批注已解决',
                            )
                          }
                        >
                          <Check />
                          {t.testFailure ? '已复跑通过' : '解决'}
                        </button>
                      )
                    )}
                  </>
                )}
              </footer>
              {reply === key && (
                <div className="reply-input row">
                  <input
                    aria-label="回复内容"
                    placeholder="回复这条批注…"
                    value={replies[key] ?? ''}
                    onChange={(e) => setReplies({ ...replies, [key]: e.target.value })}
                    autoFocus
                  />
                  <button
                    title="发送回复"
                    disabled={disabled || (stale && !retryReply) || !replies[key]?.trim()}
                    onClick={async () => {
                      if (await perform(() => write('review_reply', replyInput), '回复已保存')) {
                        setReplies({ ...replies, [key]: '' })
                        setReply('')
                      }
                    }}
                  >
                    <Send />
                  </button>
                </div>
              )}
            </article>
          )
        })}
      </div>
      {stale && !retryAdd && (
        <button className="warning stale" onClick={() => setVersion(d.revision)}>
          图已更新。核对内容后，点此使用新版本
        </button>
      )}
      <div className="compose">
        <div className="row targeting">
          <span>{selection.length ? '选中 ' + selection.join('、') : '批注整张图'}</span>
          {!!selection.length && (
            <button onClick={clear} title="取消选择">
              <X />
            </button>
          )}
        </div>
        {kind === 'drift' && (
          <label className="row check">
            <input type="checkbox" checked={failure} onChange={(e) => setFailure(e.target.checked)} />
            记录测试失败，复跑后才能解决
          </label>
        )}
        <div className="composer">
          <textarea
            aria-label="新增批注内容"
            placeholder="写下问题或建议…"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void add()
            }}
          />
          <div className="row">
            <Select label="批注类型" value={kind} options={kindLabels} onChange={(v) => setKind(v as Kind)} />
            <button className="primary" disabled={!canAdd} onClick={() => void add()}>
              <Send />
              {retryAdd ? '重试并核对回执' : '发布'}
            </button>
          </div>
        </div>
      </div>
    </>
  )
}

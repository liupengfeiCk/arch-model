import { useState } from 'react'
import { Check, GitBranch, ShieldCheck, ChevronRight, Plus, TriangleAlert } from 'lucide-react'
import type { Action } from '../contracts/index.ts'
import type { ProposalState, Status, ReviewIdentity } from '../contracts/view.ts'
import { actionLabels, blockerNames, context, Modal, phases } from './ui.tsx'
import { Rebase } from './Rebase.tsx'
import { api, write } from './api.ts'

export type Perform = (job: () => Promise<unknown>, message: string) => Promise<boolean>
function describeIdentity(person: ReviewIdentity) {
  return (
    [
      person.host && '宿主 ' + person.host,
      person.hostSessionId && '会话 ' + person.hostSessionId,
      person.mcpInstanceId && 'MCP ' + person.mcpInstanceId,
      person.sessionTag && '自报标签 ' + person.sessionTag,
    ]
      .filter(Boolean)
      .join(' · ') || '无可用身份'
  )
}
type ReviewReport = NonNullable<ProposalState['strict']>['records']['reports'][number]
function ReviewOrigins({ report }: { report: ReviewReport }) {
  return (
    <div className="review-origins">
      <p>
        复核人 {report.reviewerId} · {describeIdentity(report.identity)}
      </p>
      <p>当前{report.stage === 'design' ? '设计' : '实施'}参与者</p>
      {report.participants.length
        ? report.participants.map((person, i) => <div key={i}>{describeIdentity(person)}</div>)
        : '无可用身份'}
      {report.identityHints.length > 0 && (
        <p className="warning">
          {report.identityHints
            .map((h) => (h === 'shared-mcp-instance' ? '共享 MCP 实例' : '自报标签相同'))
            .join('、')}
          。这些信息无法证明会话相同或独立。
        </p>
      )}
    </div>
  )
}
const testIssues: Record<string, string> = {
  'log-missing': '找不到日志',
  'unsafe-log-path': '日志路径不安全',
  'invalid-log-file': '日志不是普通文件或超过 8 MiB',
  'log-unreadable': '无法读取日志',
  'invalid-log-digest': '需要 64 位十六进制 SHA-256',
  'log-digest-mismatch': '日志字节与摘要不符',
  'unverified-source': '源码快照不完整',
  'test-not-passed': '测试未成功退出',
  'stale-source': '源码快照已变化',
  'invalid-test-time': '测试时间无效',
}
interface Props {
  p: ProposalState | null
  status: Status
  perform: Perform
  draft: () => void
  go: (key: string) => void
  choose: (id: string) => void
  disabled: boolean
  work: (path: string) => void
}
export function Evolution({ p, status, perform, draft, go, choose, disabled, work }: Props) {
  const [comparing, setComparing] = useState(false)
  const [prior, setPrior] = useState<ProposalState>()
  const [action, setAction] = useState<Action>()
  const [lock, setLock] = useState(false)
  const [reason, setReason] = useState('')
  const [extra, setExtra] = useState<Record<string, unknown>>({})
  const [preview, setPreview] = useState<ProposalState>()
  if (!p)
    return (
      <section className="evolution">
        <div className="intro">
          <GitBranch />
          <h2>从现状推演目标</h2>
          <p>在候选方案中设计变化。批准方案后，正式图随实现进度更新。</p>
          <button className="primary" disabled={disabled} onClick={draft}>
            <Plus />
            新建方案
          </button>
        </div>
        {status.items.map((item) => (
          <button className="option" key={item.id} onClick={() => choose(item.id)}>
            {item.title}
            <ChevronRight />
          </button>
        ))}
      </section>
    )
  const meta = p.meta,
    strict = p.governance === 'strict'
  const pendingReview = preview?.strict?.records.reports.find((r) => r.id === extra.reportId)
  function prompt(act: Action, data: Record<string, unknown> = {}) {
    setAction(act)
    setExtra(data)
    setReason('')
    setLock(false)
    if (p) setPreview(p)
    setPrior(undefined)
    if (act === 'replace') {
      const item = status.items.find((item) => item.status === 'approved')
      if (item)
        void perform(async () => setPrior(await api('proposal_get', { proposalId: item.id })), '已读取原目标')
    }
  }
  async function commit() {
    if (!action || !preview) return
    const input: Record<string, unknown> = {
      ...context(preview),
      action,
      confirmed: true,
      previewDigest: preview.previewDigest,
      reason: reason || undefined,
      lockOnly: lock,
      ...extra,
    }
    if (action === 'replace') {
      if (!prior) return
      input.prior = context(prior)
    }
    await perform(async () => {
      await write('proposal_action', input)
      setAction(undefined)
      if (['archive', 'abort', 'discard'].includes(action)) choose('')
    }, actionLabels[action] + '成功')
  }
  const allowed = p.available.filter(
    (a) => !['accept-change', 'restore-missing', 'confirm-review'].includes(a),
  )
  return (
    <section className="evolution">
      <div className="row">
        <span className="phase">{phases[p.phase]}</span>
        <small>{strict ? '严格档' : '标准档'}</small>
      </div>
      <h2>{meta.title}</h2>
      <p>{meta.summary || '范围 · ' + meta.scope.join('、')}</p>
      <div className="row count">
        <b>剩余差异</b>
        <span>
          {p.remaining.length} / {p.changed.length}
        </span>
      </div>
      <progress max={Math.max(1, p.changed.length)} value={p.changed.length - p.remaining.length} />
      {p.entries
        .filter((e) => e.mode !== 'inherit' || e.conflict)
        .map((e) => (
          <div key={e.path} className="progress-item">
            <button onClick={() => go(e.path)} className="row">
              {e.conflict ? (
                <TriangleAlert />
              ) : e.remaining ? (
                <span>{e.mode === 'delete' ? '−' : e.mode === 'create' ? '+' : '~'}</span>
              ) : (
                <Check />
              )}
              {e.path}
            </button>
            {p.authorizationId &&
              e.remaining &&
              !e.conflict &&
              (!strict || p.strict?.records.batches.some((b) => b.state === 'active')) && (
                <button disabled={disabled} onClick={() => work(e.path)}>
                  {e.mode === 'delete' ? '核对删除' : '更新正式图'}
                </button>
              )}
            {e.restore && (
              <button disabled={disabled} onClick={() => prompt('restore-missing', { path: e.path })}>
                恢复误删图及批注
              </button>
            )}
            {e.accept && (
              <button onClick={() => prompt('accept-change', { path: e.path })}>核对外部更改</button>
            )}
          </div>
        ))}
      {!strict && (
        <p>
          测试 ·{' '}
          {p.threads.some((t) => t.testFailure && t.status === 'open')
            ? '存在失败'
            : p.threads.some((t) => t.testFailure)
              ? '已确认复跑，待人工核实'
              : '未报告'}
        </p>
      )}
      {p.phase === 'Draft' && (
        <details>
          <summary>调整方案</summary>
          <button className="outlined" disabled={disabled} onClick={() => setComparing(true)}>
            三方比较与重建基线
          </button>
          {!strict && (
            <button
              disabled={disabled}
              onClick={() =>
                void perform(
                  () => write('proposal_write', { ...context(p), meta: { ...meta, governance: 'strict' } }),
                  '已改为严格档',
                )
              }
            >
              升为严格档并补充复核
            </button>
          )}
          {p.entries
            .filter((e) => e.mode !== 'inherit')
            .map((e) => (
              <div key={e.path} className="progress-item">
                <span>{e.path}</span>
                <button
                  disabled={disabled}
                  onClick={() => {
                    if (window.confirm('确认放弃该路径的候选正文或删除意图，并恢复继承正式图？'))
                      void perform(
                        () =>
                          write('proposal_write', {
                            ...context(p),
                            inherit: [e.path],
                            meta: {
                              ...meta,
                              emptyTarget: false,
                              deletedDiagrams: meta.deletedDiagrams.filter((path) => path !== e.path),
                            },
                          }),
                        '已恢复继承',
                      )
                  }}
                >
                  恢复继承
                </button>
              </div>
            ))}
        </details>
      )}
      {comparing && <Rebase proposal={p} perform={perform} close={() => setComparing(false)} />}
      {meta.complexity && (
        <details>
          <summary>复杂度账本</summary>
          <p>可消除 · {meta.complexity.eliminatedAccidental.join('、') || '无'}</p>
          <p>需保留 · {meta.complexity.localizedEssential.join('、') || '无'}</p>
          <p>新抽象 · {meta.complexity.newAbstractions.join('、') || '无'}</p>
        </details>
      )}
      {meta.edgeDecisions.map((item) => (
        <div className="decision" key={item.id}>
          <button onClick={() => go(item.diagram)}>{item.rule}</button>
          <p>{item.cost}</p>
          {p.phase === 'Draft' ? (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const values = Object.fromEntries(new FormData(e.currentTarget))
                void perform(
                  () =>
                    write('proposal_decide', {
                      ...context(p),
                      decisionId: item.id,
                      confirmed: true,
                      ...values,
                    }),
                  '已记录裁决',
                )
              }}
            >
              <select name="verdict" defaultValue={item.verdict} aria-label="裁决">
                <option disabled value="pending">
                  待裁决
                </option>
                <option value="keep">保留</option>
                <option value="cut">移除</option>
                <option value="discuss">讨论</option>
                <option value="remove">撤回此裁决项</option>
              </select>
              <input name="reason" placeholder="裁决理由" required />
              <button disabled={disabled}>记录</button>
            </form>
          ) : (
            <small>
              {item.verdict} · {item.reason}
            </small>
          )}
        </div>
      ))}
      {p.strict && (
        <details open>
          <summary>严格档核验</summary>
          {p.strict.records.reports.map((r) => (
            <div className="decision" key={r.id}>
              <b>
                {r.stage} · {r.reviewerId}
              </b>
              <p>{r.summary}</p>
              <small>
                {r.verdict} · {r.confirmed ? '人工已确认' : r.independence}
              </small>
              <details>
                <summary>对照参与者身份</summary>
                <ReviewOrigins report={r} />
              </details>
              {r.confirmable && (
                <button disabled={disabled} onClick={() => prompt('confirm-review', { reportId: r.id })}>
                  核实独立性
                </button>
              )}
            </div>
          ))}
          {p.strict.records.batches.map((b) => (
            <p key={b.id}>
              批次 {b.id.slice(0, 8)} · {b.state}
            </p>
          ))}
          {p.strict.records.tests.map((r) => (
            <p key={r.runId}>
              {r.command} · {r.current ? '当前通过' : r.verified ? '历史通过，当前不可用' : '未验证'}
              {(r.unverifiedReason || r.currentLogIssue) &&
                ' · ' + (testIssues[r.unverifiedReason ?? r.currentLogIssue!] ?? '请检查测试记录')}
            </p>
          ))}
        </details>
      )}
      <div className="blockers">
        {p.blockers.map((b) => (
          <p key={b}>{blockerNames[b] ?? b}</p>
        ))}
        {p.blockers.length === 0 && (
          <p className="good row">
            <ShieldCheck />
            当前检查通过
          </p>
        )}
      </div>
      <div className="actions">
        {allowed.map((act) => (
          <button
            disabled={disabled}
            key={act}
            className={['approve', 'authorize', 'archive', 'resume'].includes(act) ? 'primary' : 'outlined'}
            onClick={() => prompt(act)}
          >
            {actionLabels[act]}
          </button>
        ))}
      </div>
      {action && preview && (
        <Modal title={actionLabels[action]} close={() => setAction(undefined)}>
          <h3>{preview.meta.title}</h3>
          <p>
            {strict ? '严格档' : '标准档'} · {preview.meta.scope.join('、')}
          </p>
          <p>允许的源码变更 · {preview.meta.sourceScope.write.join('、') || '未声明'}</p>
          {preview.entries
            .filter((e) => e.mode !== 'inherit')
            .map((e) => (
              <div key={e.path} className="mono">
                {e.mode} · {e.path}
              </div>
            ))}
          {action === 'replace' && (
            <p className="warning">
              这会撤销并归档原目标 {prior?.meta.title ?? '读取中'}。仍有 {prior?.remaining.length ?? '…'}{' '}
              张差异。
            </p>
          )}
          {['approve', 'replace'].includes(action) && !strict && (
            <label className="row check">
              <input checked={lock} type="checkbox" onChange={(e) => setLock(e.target.checked)} />
              仅锁定目标，稍后授权
            </label>
          )}
          {['approve', 'replace'].includes(action) && (
            <p>
              {strict || lock ? '批准后还需单独授权。' : '批准即允许在上述范围实施。不会自动改码或派工。'}
            </p>
          )}
          {p.previewDigest !== preview.previewDigest && (
            <p className="warning">预览已过期，请重新打开并核对。</p>
          )}
          {preview.meta.emptyTarget && (
            <p className="warning">此方案明确删除范围内最后一张图。空集不算校验通过，需单独核实删除清单。</p>
          )}
          {action === 'archive' && (
            <p>确认已核对实际实现和测试情况。归档将保存到本机用户目录，仅移除此方案。</p>
          )}
          {action === 'confirm-review' && pendingReview && (
            <>
              <p>{pendingReview.summary}</p>
              <ReviewOrigins report={pendingReview} />
              <p>请先确认复核会话独立于对应设计或实施者。本次确认只适用于该报告和当前输入。</p>
            </>
          )}
          {action === 'restore-missing' && (
            <p>从已批准的基线和最近记录的批注恢复 {String(extra.path)}，不会覆盖现有文件。</p>
          )}
          {action === 'accept-change' && <p>请核对外部变更 · {String(extra.path)}</p>}
          <textarea placeholder="补充说明" value={reason} onChange={(e) => setReason(e.target.value)} />
          <footer>
            <button onClick={() => setAction(undefined)}>取消</button>
            <button
              className="primary"
              disabled={
                disabled ||
                p.previewDigest !== preview.previewDigest ||
                (action === 'replace' && !prior) ||
                (action === 'accept-change' && !reason.trim())
              }
              onClick={() => void commit()}
            >
              确认{actionLabels[action]}
            </button>
          </footer>
        </Modal>
      )}
    </section>
  )
}

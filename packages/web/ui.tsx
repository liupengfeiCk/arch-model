import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react'
import { ChevronDown, X, CheckCircle2, TriangleAlert } from 'lucide-react'
import type { Action } from '../contracts/index.ts'
import type { ProposalState, Kind, Report } from '../contracts/view.ts'
export const kindLabels: Record<Kind, string> = {
  question: '问题',
  design: '设计',
  proposal: '提案',
  commonality: '共性',
  impl: '实施',
  drift: '偏差',
  accidental: '复杂度',
}
export const actionLabels: Record<Action, string> = {
  approve: '批准方案',
  authorize: '授权实施',
  revoke: '撤销批准',
  pause: '暂停实施',
  resume: '恢复授权',
  replace: '替换目标',
  discard: '放弃草案',
  abort: '中止方案',
  archive: '验收归档',
  'confirm-review': '确认独立性',
  return: '退回实施',
  'accept-change': '确认外部改动',
  'restore-missing': '恢复误删图及批注',
}
export const phases: Record<string, string> = {
  Draft: '草案',
  Approved: '待授权',
  Converging: '实施中',
  Paused: '已暂停',
  Reviewing: '待验收',
}
export const blockerNames: Record<string, string> = {
  'authorization-required': '等待用户授权',
  'implementation-review-required': '待独立复核实现',
  'design-review-required': '待独立复核设计',
  'no-changes': '尚未提出图谱变更',
  'rebase-required': '正式图已变化，请核对基线',
  'open-reviews': '仍有未解决的批注',
  'differences-remain': '正式图与目标仍有差异',
  'target-changed': '批准目标已变化',
  'active-proposal': '已有其他活动目标',
  'candidate-check-failed': '目标校验未通过',
  'identical-target': '目标与基线相同，请恢复继承',
  'empty-target-required': '删除范围内全部图需明确确认空目标',
  'invalid-empty-target': '空目标与删除清单不一致',
  'deletion-base-invalid': '删除前的正式基线校验未通过',
  'decision-required': '尚有待裁决事项',
  'execution-paused': '实施已暂停',
  'baseline-changed': '基线存在冲突',
  'design-discussion': '待处理设计问题',
  'failed-test': '测试失败待复跑',
  'formal-check-failed': '现状图校验未通过',
  'batch-incomplete': '严格档批次未完成',
  'impl-required': '缺少实施项',
  'test-plan-required': '缺少测试计划',
  'source-scope-required': '需声明源码和测试范围',
  'open-impl': '实施项尚未复核',
  'git-conflict': 'Git 合并冲突待解决',
  'git-unavailable': 'Git 读取失败',
  'unverified-source': '源码快照未核实',
  'batch-failed': '批次失败，需要重新授权并重试',
  'unrecorded-source-change': '发现未登记的源码变化',
  'manifest-changed': '批准清单已变化',
  'design-evidence-changed': '设计复核输入已变化',
  'branch-changed': '工作分支发生变化',
  'recovery-required': '工作区需要恢复',
}
export const Failure = createContext('')
export function context(p: Pick<ProposalState, 'id' | 'proposalRevision' | 'stateRevision'> | null) {
  return p ? { proposalId: p.id, proposalRevision: p.proposalRevision, stateRevision: p.stateRevision } : {}
}
export const basename = (path: string) => path.split('/').at(-1) ?? path
export function Modal({
  title,
  children,
  close,
  wide = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const error = useContext(Failure)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog ref={ref} onCancel={close} aria-label={title} className={wide ? 'wide' : ''}>
      <header>
        <h2>{title}</h2>
        <button title="关闭" onClick={close}>
          <X />
        </button>
      </header>
      {error && (
        <p role="alert" className="warning">
          {error}
        </p>
      )}
      {children}
    </dialog>
  )
}
export function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: Record<string, string>
  onChange: (v: string) => void
}) {
  return (
    <div className="select">
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {Object.entries(options).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
      <ChevronDown />
    </div>
  )
}
export function CheckSummary({ report }: { report: Report }) {
  return (
    <div className="check-summary">
      <div className={'row ' + (report.passed ? 'good' : 'warning')}>
        {report.passed ? <CheckCircle2 /> : <TriangleAlert />}
        <strong>
          {report.view === 'formal' ? '正式图' : report.view} ·{' '}
          {report.status === 'empty' ? '空集，未渲染' : report.passed ? '通过' : '未通过'}
        </strong>
        <small>{{ acceptance: '验收范围', partial: '指定路径', full: '完整视图' }[report.coverage]}</small>
        <span>
          {report.scannedPaths.length} / {report.expectedPaths.length} 张
        </span>
      </div>
      {report.failures.map((f, i) => (
        <p key={i}>
          <b>
            {f.path} {f.line ? 'L' + f.line : ''} · {f.stage}
          </b>
          <br />
          {f.error}
        </p>
      ))}
      {report.missingPaths.map((path) => (
        <p key={path}>缺失 {path}</p>
      ))}
      {report.skippedPaths.map((path) => (
        <p key={path}>跳过 {path}</p>
      ))}
      <details>
        <summary>扫描范围</summary>
        {report.scannedPaths.map((path) => (
          <div className="mono" key={path}>
            {path}
          </div>
        ))}
      </details>
    </div>
  )
}
export function Mark() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className="brand-mark">
      <path d="M16 2 30 10 16 18 2 10Z" fill="#047d73" />
      <path d="m2 13 14 8 14-8v5l-14 8-14-8Z" fill="#24b7a2" />
      <path d="m2 21 14 8 14-8v3l-14 8-14-8Z" fill="#6adac3" />
    </svg>
  )
}

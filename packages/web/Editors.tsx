import { useState } from 'react'
import { Check, Copy, ArrowUpRight } from 'lucide-react'
import { context, Modal } from './ui.tsx'
import type { Diagram, ProposalState, Status } from '../contracts/view.ts'
import { api, write } from './api.ts'
import { Embedded } from './Embedded.tsx'
import { handoffs, type HandoffTask } from '../../integrations/handoff.ts'
import type { HostTarget } from '../contracts/index.ts'
import type { FileInfo } from '../contracts/view.ts'
import type { Perform } from './Evolution.tsx'

type Base = { perform: Perform; close: () => void }
export function NewDraft({
  status,
  perform,
  close,
  choose,
  initial,
}: Base & { status: Status; choose: (id: string) => void; initial: string }) {
  const [scope, setScope] = useState(initial)
  return (
    <Modal title="新建演进方案" close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          const form = new FormData(e.currentTarget)
          const proposalId = String(form.get('id'))
          const meta = {
            title: form.get('title'),
            summary: form.get('summary'),
            scope: scope
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
            governance: form.get('strict') ? 'strict' : undefined,
            sourceScope: {
              write: String(form.get('source'))
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
            },
          }
          if (
            await perform(
              () => write('proposal_write', { proposalId, proposalRevision: null, meta }),
              '已创建草案',
            )
          ) {
            close()
            choose(proposalId)
          }
        }}
      >
        <label>
          方案名称
          <input autoFocus required name="title" placeholder="统一行动执行入口" />
        </label>
        <label>
          方案 ID
          <input required pattern="[a-z0-9][a-z0-9\-]{0,62}" name="id" placeholder="battle-kernel" />
        </label>
        <label>
          图谱范围 · 文件或目录，逗号分隔
          <input value={scope} required onChange={(e) => setScope(e.target.value)} placeholder="battle" />
        </label>
        {scope === '.' && <p className="warning">将整个项目纳入候选范围</p>}
        <label>
          源码可修改范围 · 项目相对路径
          <input name="source" placeholder="src/battle, tests/battle" />
        </label>
        <label>
          方案说明
          <textarea name="summary" placeholder="要解决的问题和取舍" />
        </label>
        <label className="row check">
          <input
            type="checkbox"
            name="strict"
            disabled={status.governance === 'strict'}
            defaultChecked={status.governance === 'strict'}
          />
          严格档 · 独立复核、批次和测试证据
        </label>
        <footer>
          <button type="button" onClick={close}>
            取消
          </button>
          <button className="primary">创建草案</button>
        </footer>
      </form>
    </Modal>
  )
}
export interface Editing {
  doc?: Diagram
  proposal: ProposalState | null
  implement?: boolean
  initialPath?: string
  remove?: boolean
}
export function Editor({
  editing,
  disabled,
  perform,
  close,
  go,
}: Base & { editing: Editing; go: (path: string) => void; disabled: boolean }) {
  const { doc: d, proposal: p, implement, remove } = editing
  const [body, setBody] = useState(d?.body ?? 'flowchart LR\n    A["入口"] --> B["处理"]\n')
  const [path, setPath] = useState(d?.path ?? editing.initialPath ?? '')
  const [basis, setBasis] = useState('')
  const [emptyTarget, setEmptyTarget] = useState(p?.meta.emptyTarget ?? false)
  const [deleting, setDeleting] = useState(remove ?? false)
  const [transferImpl, setTransfer] = useState(false)
  const needsTransfer =
    deleting &&
    implement &&
    p?.governance === 'strict' &&
    d?.reviews.some((t) => t.kind === 'impl' && t.status === 'open')
  const inherited = d && ['inherit', 'annotation-only'].includes(d.source)
  const correcting = !!d && !p
  const title = implement ? '同步已实现的正式图' : p ? '编辑候选图' : d ? '修正正式图' : '新建正式图'
  async function save() {
    let job
    if (deleting && p) {
      job = implement
        ? () =>
            write('diagram_delete', {
              ...context(p),
              authorizationId: p.authorizationId,
              batchId: p.strict?.records.batches.find((b) => b.state === 'active')?.id,
              path,
              expectedRevision: d?.revision,
              transferImpl: (needsTransfer && transferImpl) || undefined,
              confirmed: true,
            })
        : () =>
            write('proposal_write', {
              ...context(p),
              inherit: d?.source === 'replace' ? [path] : undefined,
              meta: { ...p.meta, emptyTarget, deletedDiagrams: [...p.meta.deletedDiagrams, path] },
            })
    } else {
      job = () =>
        write('diagram_write', {
          ...context(p),
          path,
          body,
          intent: implement ? 'implement' : p ? 'candidate' : correcting ? 'correct' : 'model',
          basis: correcting ? basis : undefined,
          mode: p && !implement ? (d && d.source !== 'create' ? 'replace' : 'create') : undefined,
          expectedRevision: inherited ? null : (d?.revision ?? null),
          batchId: implement ? p?.strict?.records.batches.find((b) => b.state === 'active')?.id : undefined,
          expectedSourceRevision: inherited ? d.sourceRevision : undefined,
          authorizationId: implement ? p?.authorizationId : undefined,
        })
    }
    if (await perform(job, '已保存 ' + path)) {
      close()
      go(path)
    }
  }
  return (
    <Modal title={title} close={close} wide>
      <label>
        图谱相对路径
        <input
          value={path}
          readOnly={!!d || implement}
          placeholder="battle/domain.mmd"
          onChange={(e) => setPath(e.target.value)}
        />
      </label>
      {implement && <p className="warning">仅登记实际已实现的内容。当前操作会修改正式图。</p>}
      {p && d && d.source !== 'create' && !implement && (
        <label className="row check">
          <input type="checkbox" checked={deleting} onChange={(e) => setDeleting(e.target.checked)} />
          计划删除此图
        </label>
      )}
      {needsTransfer && (
        <label className="row check">
          <input type="checkbox" checked={transferImpl} onChange={(e) => setTransfer(e.target.checked)} />
          将未完成的实施批注转入方案的删除记录，保留复核关联
        </label>
      )}
      {deleting && !implement && (
        <label className="row check">
          <input type="checkbox" checked={emptyTarget} onChange={(e) => setEmptyTarget(e.target.checked)} />
          删除范围内最后一张图，明确批准空目标
        </label>
      )}
      {deleting ? (
        <p>
          {implement ? '确认实际已删除该实现，相关讨论和跳转均已处置。' : '仅记录删除意图，正式图保持不变。'}
        </p>
      ) : (
        <textarea
          className="editor"
          aria-label="Mermaid 正文"
          spellCheck={false}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      )}
      {correcting && (
        <label>
          源码依据
          <input
            value={basis}
            onChange={(e) => setBasis(e.target.value)}
            placeholder="文件路径与当前实现说明"
          />
        </label>
      )}
      <footer>
        <button onClick={close}>取消</button>
        <button
          className="primary"
          disabled={
            disabled ||
            !path.trim() ||
            !body.trim() ||
            (correcting && !basis.trim()) ||
            (needsTransfer && !transferImpl)
          }
          onClick={() => void save()}
        >
          {deleting ? (implement ? '确认删除正式图' : '记录删除意图') : '保存'}
        </button>
      </footer>
    </Modal>
  )
}

export function Handoff({
  d,
  p,
  selection,
  perform,
  close,
  files,
}: Base & { d: Diagram; p: ProposalState | null; selection: string[]; files: FileInfo[] }) {
  const [task, setTask] = useState<HandoffTask>()
  const [mode, setMode] = useState<HandoffTask['mode']>('read-only')
  const [note, setNote] = useState('核对图中职责和实际实现，列出相关源码位置和风险。')
  const [result, setResult] = useState('')
  const [host, setHost] = useState<HostTarget>('generic')
  const [extra, setExtra] = useState<string[]>([])
  const [useSkill, setSkill] = useState(false)
  const [deepLink, setDeepLink] = useState(false)
  const preview = task ? handoffs[host].render(task, note, { skillDiscovery: useSkill, deepLink }) : null
  const related = files.filter(
    (file) => file.path !== d.path && (mode !== 'implement' || p?.changed.includes(file.path)),
  )
  const check = async () => {
    if (!task) return false
    try {
      await api('task_check', { taskId: task.taskId })
      return true
    } catch {
      setResult('任务已过期或连接中断，请重新生成。')
      return false
    }
  }
  return (
    <Modal title="交接给 Coding Agent" close={close}>
      <p>
        {p?.meta.title ?? '正式图'} · {d.path}
      </p>
      <p>选中范围 · {selection.join('、') || '整张图'}</p>
      {!task || !preview ? (
        <>
          <label>
            任务模式
            <select
              value={mode}
              onChange={(e) => {
                const choice = e.target.value as HandoffTask['mode']
                setMode(choice)
                setExtra([])
                setNote(
                  {
                    'read-only': '核对图中职责和实际实现，列出相关源码位置和风险。',
                    design: '结合源码提出候选设计，说明取舍和影响。',
                    review: '复核设计或实现，报告风险和核验缺口。',
                    implement: '按已批准范围实施并验证，按实际进度更新正式图。',
                  }[choice],
                )
              }}
            >
              <option value="read-only">只读分析</option>
              <option value="review">复核</option>
              {p?.phase === 'Draft' && <option value="design">设计草案</option>}
              {p?.authorizationId && p.changed.includes(d.path) && (
                <option value="implement">授权实施</option>
              )}
            </select>
          </label>
          {related.length > 0 && (
            <details>
              <summary>附加图谱 · 已选 {extra.length} 张</summary>
              {related.map((file) => (
                <label key={file.path} className="row check">
                  <input
                    type="checkbox"
                    checked={extra.includes(file.path)}
                    onChange={(e) =>
                      setExtra(
                        e.target.checked ? [...extra, file.path] : extra.filter((path) => path !== file.path),
                      )
                    }
                  />
                  {file.path}
                </label>
              ))}
            </details>
          )}
          <footer>
            <button
              className="primary"
              onClick={() =>
                void perform(
                  async () =>
                    setTask(
                      await write('task_create', {
                        ...context(p),
                        mode,
                        confirmed: true,
                        authorizationId: mode === 'implement' ? p?.authorizationId : undefined,
                        diagrams: [
                          { path: d.path, revision: d.revision, nodeIds: selection },
                          ...related
                            .filter((file) => extra.includes(file.path))
                            .map(({ path, revision }) => ({ path, revision, nodeIds: [] })),
                        ],
                      }),
                    ),
                  '任务已生成',
                )
              }
            >
              生成交接预览
            </button>
          </footer>
        </>
      ) : (
        <>
          <label>
            交接目标
            <select
              value={host}
              onChange={(e) => {
                setHost(e.target.value as HostTarget)
                setSkill(false)
                setDeepLink(false)
                setResult('')
              }}
            >
              {Object.entries(handoffs).map(([name, adapter]) => (
                <option value={name} key={name}>
                  {adapter.title}
                </option>
              ))}
            </select>
          </label>
          {(host === 'codex' || host === 'claude') && (
            <label className="row check">
              <input type="checkbox" checked={useSkill} onChange={(e) => setSkill(e.target.checked)} />
              宿主已识别技能，添加调用前缀
            </label>
          )}
          {host === 'codex' && (
            <label className="row check">
              <input type="checkbox" checked={deepLink} onChange={(e) => setDeepLink(e.target.checked)} />
              启用 Codex 桌面链接，仅预填任务编号和模式
            </label>
          )}
          <label>
            任务说明
            <textarea
              value={note}
              onChange={(e) => {
                setNote(e.target.value)
                setResult('')
              }}
            />
          </label>
          <textarea
            rows={7}
            aria-label="交接内容"
            value={preview.text}
            readOnly
            onFocus={(e) => e.target.select()}
          />
          <p>
            外部会话能力未知。请在目标会话核实工具和任务版本。有效期至{' '}
            {new Date(task.expires).toLocaleTimeString()}。
          </p>
          {host === 'codex' && <Embedded task={task} note={note} />}
          <footer>
            <span>{result}</span>
            <button
              onClick={async () => {
                if (
                  await perform(
                    () => write('task_revoke', { taskId: task.taskId, confirmed: true }),
                    '交接已撤销',
                  )
                )
                  close()
              }}
            >
              撤销
            </button>
            {preview.href && (
              <button
                className="outlined"
                onClick={async () => {
                  if ((await check()) && preview.href) {
                    window.location.href = preview.href
                    setResult('已请求打开')
                  }
                }}
              >
                <ArrowUpRight />
                Codex
              </button>
            )}
            <button
              className="primary"
              onClick={async () => {
                if (!(await check())) return
                try {
                  await navigator.clipboard.writeText(preview.text)
                  setResult('已复制')
                } catch {
                  setResult('请手动复制')
                }
              }}
            >
              {result === '已复制' ? <Check /> : <Copy />}复制任务
            </button>
          </footer>
        </>
      )}
    </Modal>
  )
}

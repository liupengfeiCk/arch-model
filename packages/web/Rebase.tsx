import { useEffect, useState } from 'react'
import type { ProposalState } from '../contracts/view.ts'
import { api, write } from './api.ts'
import { context, Modal } from './ui.tsx'
import type { Perform } from './Evolution.tsx'

export interface Comparison {
  path: string
  base: string | null
  current: string | null
  target: string | null
}
export function ThreeWay({ item }: { item: Comparison }) {
  return (
    <div className="three-way">
      {(['base', 'current', 'target'] as const).map((key, index) => (
        <section key={key}>
          <b>{['创建基线', '正式现状', '候选目标'][index]}</b>
          <pre>{item[key] ?? '（缺失）'}</pre>
        </section>
      ))}
    </div>
  )
}
type Snapshot = Pick<ProposalState, 'id' | 'entries' | 'meta' | 'proposalRevision' | 'stateRevision'> & {
  threeWay: Comparison[]
}
export function Rebase({
  proposal,
  perform,
  close,
}: {
  proposal: ProposalState
  perform: Perform
  close: () => void
}) {
  const [data, setData] = useState<Snapshot>()
  const [scope, setScope] = useState(proposal.meta.scope.join(', '))
  const [error, setError] = useState('')
  const [choices, setChoices] = useState<Record<string, string>>({})
  useEffect(() => {
    let active = true
    void api<Snapshot>('proposal_rebase_preview', { proposalId: proposal.id })
      .then((value) => {
        if (active) setData(value)
      })
      .catch((e) => {
        if (active) setError(e.message)
      })
    return () => {
      active = false
    }
  }, [proposal.id])
  const changes = data?.threeWay.filter((i) => i.base !== i.current || i.current !== i.target) ?? []
  const editable = (item: Comparison) =>
    data?.entries.some((e) => e.path === item.path && e.mode !== 'inherit')
  const pending = changes.some((i) => editable(i) && i.base !== i.current && !choices[i.path])
  const outdated = data && data.proposalRevision !== proposal.proposalRevision
  return (
    <Modal title="三方比较与重建基线" close={close} wide>
      <p>
        修改范围将撤销旧任务与复核。旧基线保存在当前草案的历史中。手工合并可先关闭窗口编辑候选图，再核对结果。
      </p>
      <label>
        图谱范围 · 逗号分隔
        <input value={scope} onChange={(e) => setScope(e.target.value)} />
      </label>
      {scope
        .split(',')
        .map((s) => s.trim())
        .includes('.') && <p className="warning">将整个项目纳入范围</p>}
      {data && (
        <details>
          <summary>引用和影响范围 · {data.entries.length} 张</summary>
          {data.entries.map((e) => (
            <p key={e.path}>
              {e.path} · {e.category}
            </p>
          ))}
        </details>
      )}
      {changes.map((item) => (
        <div key={item.path} className="compare-item">
          <h3>{item.path}</h3>
          <ThreeWay item={item} />
          {editable(item) && (
            <label>
              处理方式
              <select
                aria-label={'处理 ' + item.path}
                value={choices[item.path] ?? (item.base === item.current ? 'keep' : '')}
                onChange={(e) => setChoices({ ...choices, [item.path]: e.target.value })}
              >
                <option disabled value="">
                  请选择处理方式
                </option>
                <option value="inherit">采纳正式现状</option>
                <option value="keep">保留候选目标</option>
              </select>
            </label>
          )}
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
      {outdated && <p className="warning">预览后输入已变化，请重新比较。</p>}
      <footer>
        <button onClick={close}>取消</button>
        <button
          className="primary"
          disabled={!data || pending || outdated || !scope.trim()}
          onClick={async () => {
            if (
              data &&
              (await perform(
                () =>
                  write('proposal_rebase', {
                    ...context(data),
                    choices,
                    confirmed: true,
                    scope: scope
                      .split(',')
                      .map((k) => k.trim())
                      .filter(Boolean),
                  }),
                '已更新基线',
              ))
            )
              close()
          }}
        >
          确认重建基线
        </button>
      </footer>
    </Modal>
  )
}

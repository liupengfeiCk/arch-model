import { useState } from 'react'
import { api, write } from './api.ts'
import type { Perform } from './Evolution.tsx'
import { ThreeWay, type Comparison } from './Rebase.tsx'

type Controls = { perform: Perform; done: (id: string) => void }
type Manifest = {
  title: string
  proposalId: string
  scope: string[]
  files: string[]
  discussions: number
  decisions: number
  reports: number
  previewDigest: string
}
export function ExportBundle({
  perform,
  source,
}: Pick<Controls, 'perform'> & {
  source: { proposalId: string } | { archiveId: string }
}) {
  const [preview, setPreview] = useState<Manifest>()
  const archived = 'archiveId' in source
  const op = archived ? 'archive_export' : 'proposal_export'
  if (!preview)
    return (
      <button
        onClick={() =>
          void perform(async () => {
            setPreview(await api(op, { ...source, confirmed: false }))
          }, '请核对导出内容')
        }
      >
        {archived ? '预览导出归档' : '预览导出方案'}
      </button>
    )
  return (
    <div className="archive-item">
      <b>
        {preview.title} · {preview.scope.join('、')}
      </b>
      <p>
        包含图谱正文与元数据、{preview.discussions} 条讨论、{preview.decisions} 条裁决和 {preview.reports}{' '}
        份复核摘要。请核对后再分享。
      </p>
      <ul>
        {preview.files.map((path) => (
          <li key={path}>{path}</li>
        ))}
      </ul>
      <button onClick={() => setPreview(undefined)}>取消导出</button>
      <button
        className="outlined"
        onClick={() =>
          void perform(async () => {
            const bundle = await api(op, { ...source, confirmed: true, previewDigest: preview.previewDigest })
            const link = document.createElement('a')
            const url = URL.createObjectURL(
              new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' }),
            )
            link.href = url
            link.download = preview.proposalId + '.arch-model.json'
            link.click()
            setTimeout(() => URL.revokeObjectURL(url), 1000)
            setPreview(undefined)
          }, '已请求浏览器下载共享包')
        }
      >
        确认导出并下载
      </button>
    </div>
  )
}

type DraftPreview = {
  previewDigest: string
  changes: string[]
  threeWay: Comparison[]
  linkErrors: { path: string; link: { line: number; raw: string; error: string } }[]
}
// Imported files and local archives share the same validation and preview.
export function RestoreDraft({ archiveId, perform, done }: Controls & { archiveId?: string }) {
  const [file, setFile] = useState<File>()
  const [name, setName] = useState('')
  const [preview, setPreview] = useState<DraftPreview>()
  const action = archiveId ? '恢复' : '导入'
  async function submit() {
    const proposalId = name.trim()
    const makeRequest = async () => {
      const args = { proposalId, confirmed: true, previewDigest: preview?.previewDigest }
      if (archiveId) return write<DraftPreview>('recovery_action', { ...args, action: 'restore', archiveId })
      if (!file || file.size > 8 * 1024 * 1024) throw Error('请选择不超过 8 MiB 的 JSON 共享包')
      const bundle = JSON.parse(await file.text())
      return write<DraftPreview>('proposal_import', { ...args, bundle })
    }
    if (!preview) await perform(async () => setPreview(await makeRequest()), '已生成' + action + '预览')
    else if (await perform(makeRequest, '已' + action + '到新草案')) done(proposalId)
  }
  return (
    <>
      {!archiveId && (
        <label>
          共享包文件
          <input
            type="file"
            accept=".json,application/json"
            onChange={(e) => {
              setFile(e.target.files?.[0])
              setPreview(undefined)
            }}
          />
        </label>
      )}
      <label>
        {archiveId ? '新草案 ID' : '导入草案 ID'}
        <input
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setPreview(undefined)
          }}
        />
      </label>
      {preview && (
        <>
          <p>
            与当前基线差异 {preview.changes.length} 项 · 无效链接 {preview.linkErrors.length}{' '}
            项。历史授权和复核不生效。
          </p>
          {preview.threeWay.map((item) => (
            <details key={item.path}>
              <summary>{item.path}</summary>
              <ThreeWay item={item} />
            </details>
          ))}
          {preview.linkErrors.map(({ path, link }, i) => (
            <p className="warning" key={i}>
              {path} 第 {link.line} 行 · {link.raw} · {link.error}
            </p>
          ))}
          <button onClick={() => setPreview(undefined)}>取消预览</button>
        </>
      )}
      <button
        className="outlined"
        disabled={!name.trim() || (!archiveId && !file) || !!preview?.linkErrors.length}
        onClick={() => void submit()}
      >
        {(preview ? '确认' : '预览') + action}
      </button>
    </>
  )
}

type Migration = {
  legacyStatus?: string
  kind: string
  reason?: string
  proposal: { scope?: unknown; status?: unknown }
  previewDigest: string
  comparison: { path: string; current: string | null; legacy: string | null; deleted: boolean }[]
}
export function Migrate({ proposalId, perform, done }: Controls & { proposalId: string }) {
  const [preview, setPreview] = useState<Migration>()
  const [scope, setScope] = useState('')
  const [choices, setChoices] = useState<Record<string, string>>({})
  const [baseline, setBaseline] = useState(false)
  if (!preview)
    return (
      <button
        onClick={() =>
          void perform(async () => {
            const [item] = await api<Migration[]>('migration_preview', { proposalId })
            if (!item?.previewDigest || item.kind !== 'legacy') throw Error(item?.reason ?? '旧版方案已变化')
            setPreview(item)
            setScope(Array.isArray(item.proposal.scope) ? item.proposal.scope.join(', ') : '')
            setChoices({})
            setBaseline(false)
          }, '请核对基线与每张图的意图')
        }
      >
        预览迁移 {proposalId}
      </button>
    )
  const paths = scope
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  return (
    <>
      <p>
        原阶段 {String(preview.legacyStatus ?? preview.proposal.status ?? '未知')}
        。完整备份旧目录后移出活动区，生成未授权的新草案。正式图保持原样。
      </p>
      <label>
        迁移范围 · 逗号分隔
        <input value={scope} onChange={(e) => setScope(e.target.value)} />
      </label>
      {paths.includes('.') && <p className="warning">将整个项目纳入范围</p>}
      {preview.comparison.map(({ path, current, legacy, deleted }) => (
        <section key={path}>
          <details>
            <summary>比较 {path}</summary>
            <b>当前正式图</b>
            <pre>{current ?? '（缺失）'}</pre>
            <b>旧版候选</b>
            <pre>{legacy ?? '（缺失）'}</pre>
          </details>
          <label>
            迁移意图 · {path}
            <select
              value={choices[path] ?? ''}
              onChange={(e) => setChoices({ ...choices, [path]: e.target.value })}
            >
              <option value="">请选择处理方式</option>
              {!deleted && current !== null && <option value="inherit">继承正式图，保留候选讨论</option>}
              {!deleted && current !== null && <option value="replace">覆盖候选正文</option>}
              {!deleted && current === null && <option value="create">新增候选图</option>}
              {current !== null && <option value="delete">记录删除意图</option>}
            </select>
          </label>
        </section>
      ))}
      <label className="row check">
        <input type="checkbox" checked={baseline} onChange={(e) => setBaseline(e.target.checked)} />
        已核实当前正式图可作为迁移基线
      </label>
      <button onClick={() => setPreview(undefined)}>取消迁移</button>
      <button
        className="outlined"
        disabled={!baseline || !paths.length || preview.comparison.some((item) => !choices[item.path])}
        onClick={() =>
          void perform(async () => {
            const result = await write<{ proposalId: string }>('migration_apply', {
              proposalId,
              scope: paths,
              choices,
              baselineConfirmed: true,
              confirmed: true,
              previewDigest: preview.previewDigest,
            })
            done(result.proposalId)
          }, '已备份并迁移到新草案')
        }
      >
        确认备份并迁移
      </button>
    </>
  )
}

import React, { useState } from 'react'
import {
  Search,
  Folder,
  FolderOpen,
  Plus,
  ChevronRight,
  ChevronDown,
  Workflow,
  Boxes,
  Network,
  Database,
  GitBranch,
  FileCode2,
  ListFilter,
  ArrowDownUp,
  Layers,
} from 'lucide-react'
import type { FileInfo, Tree as TreeInfo, ProposalState, Status } from '../contracts/view.ts'
import { basename } from './ui.tsx'

const icons: Record<string, typeof Network> = {
  DOMAIN: Boxes,
  OVERVIEW: Network,
  DATA: Database,
  FLOW: Workflow,
  CLASS: FileCode2,
  SEQUENCE: ArrowDownUp,
  STATE: GitBranch,
}
export const names: Record<string, string> = {
  DOMAIN: '领域模型',
  OVERVIEW: '系统全景',
  DATA: '数据模型',
  FLOW: '流程图',
  CLASS: '类图',
  SEQUENCE: '时序图',
  STATE: '状态图',
}
type Props = {
  tree: TreeInfo
  status: Status
  current: string
  p: ProposalState | null
  onOpen: (path: string) => void
  onView: (id: string) => void
  create: () => void
  draft: () => void
  disabled: boolean
  changed: string[]
}
export function Tree({ tree, status, current, p, onOpen, onView, create, draft, disabled, changed }: Props) {
  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState<string[]>([])
  const [filter, setFilter] = useState('all')
  const all = [
    ...tree.diagrams,
    ...tree.deleted.map((path) => ({
      path,
      kind: 'OTHER',
      source: 'delete',
      open: tree.deletedOpen?.[path] ?? 0,
      revision: '',
    })),
  ]
  const items = all.filter(
    (file) =>
      file.path.toLowerCase().includes(query.toLowerCase()) &&
      (filter === 'all' ||
        (filter === 'open' && file.open) ||
        (filter === 'changed' && changed.includes(file.path)) ||
        (filter === 'top' && !file.path.includes('impl/'))),
  )
  const leaf = (file: FileInfo, depth: number) => {
    const Icon = icons[file.kind] ?? FileCode2
    return (
      <button
        key={file.path}
        style={{ paddingLeft: 10 + depth * 16 }}
        onClick={() => onOpen(file.path)}
        title={file.path}
        aria-current={file.path === current ? 'page' : undefined}
        className={'file row ' + file.source}
      >
        <Icon />
        <span>{basename(file.path)}</span>
        {changed.includes(file.path) && <i title="有差异" />}
        {file.open > 0 && <b>{file.open}</b>}
      </button>
    )
  }
  function group(prefix: string, depth: number): React.ReactNode {
    const files = items.filter((f) => f.path.startsWith(prefix))
    const folders = [
      ...new Set(
        files
          .map((f) => f.path.slice(prefix.length))
          .filter((k) => k.includes('/'))
          .map((k) => k.split('/')[0]),
      ),
    ]
    return (
      <>
        {files.filter((f) => !f.path.slice(prefix.length).includes('/')).map((f) => leaf(f, depth))}
        {folders.sort().map((folder) => {
          const path = prefix + folder + '/',
            folded = !query && collapsed.includes(path)
          const count = files.filter((f) => f.path.startsWith(path)).reduce((n, f) => n + f.open, 0)
          return (
            <div key={path}>
              <button
                className="folder row"
                aria-expanded={!folded}
                style={{ paddingLeft: 4 + depth * 16 }}
                onClick={() =>
                  setCollapsed(folded ? collapsed.filter((k) => k !== path) : [...collapsed, path])
                }
              >
                {folded ? <ChevronRight /> : <ChevronDown />}
                {folded ? <Folder /> : <FolderOpen />}
                <span>{folder}</span>
                {count > 0 && <small>{count}</small>}
              </button>
              {!folded && group(path, depth + 1)}
            </div>
          )
        })}
      </>
    )
  }
  return (
    <aside className="navigator">
      <div className="aside-heading">
        <strong>架构目录</strong>
        <button onClick={create} disabled={disabled} title="新建图">
          <Plus />
        </button>
      </div>
      <div className="searchrow row">
        <label>
          <Search />
          <input
            aria-label="搜索架构图"
            placeholder="搜索架构图"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <div className={'filter ' + (filter !== 'all' ? 'filtered' : '')} title="筛选">
          <ListFilter />
          <select value={filter} aria-label="筛选" onChange={(e) => setFilter(e.target.value)}>
            <option value="all">全部图谱</option>
            <option value="open">有待处理批注</option>
            <option value="top">隐藏实现层</option>
            <option value="changed">仅看变更</option>
          </select>
        </div>
      </div>
      <nav>
        {group('', 0)}
        {items.length === 0 && <p className="muted">{query || all.length ? '没有匹配的图' : '暂无架构图'}</p>}
        {Object.entries(tree.errors).map(([key, error]) => (
          <p className="warning" key={key}>
            {key} · {error}
          </p>
        ))}
      </nav>
      <section className="drafts">
        <div className="aside-heading">
          <strong>
            演进方案 <small>{status.items.length}</small>
          </strong>
          <button disabled={disabled} onClick={draft} title="新建方案">
            <Plus />
          </button>
        </div>
        <div className="draft-list">
          {status.items.map((item) => (
            <button
              key={item.id}
              className="row file"
              aria-current={p?.id === item.id ? 'page' : undefined}
              onClick={() => onView(item.id)}
            >
              <Layers />
              <span>{item.title}</span>
              <small>{item.status === 'draft' ? '草案' : '已批准'}</small>
            </button>
          ))}
          {!status.items.length && (
            <button disabled={disabled} className="new-draft" onClick={draft}>
              <GitBranch />
              创建演进方案
            </button>
          )}
          {status.errors.map((error) => (
            <p className="warning" key={error.id}>
              {error.id} · {error.message}
            </p>
          ))}
        </div>
      </section>
    </aside>
  )
}

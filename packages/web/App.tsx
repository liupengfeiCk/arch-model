import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Bot,
  Archive,
  PanelLeft,
  PanelRight,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  GitBranch,
  MessagesSquare,
  CheckCheck,
  FileCode2,
  Network,
  GitCompare,
  SquarePen,
  Plus,
  RefreshCw,
  FolderOpen,
  CircleAlert,
  X,
  LoaderCircle,
  ClipboardCheck,
} from 'lucide-react'
import { api, request } from './api.ts'
import type {
  Diagram,
  Difference,
  ProposalState,
  Report,
  Review,
  Status,
  Tree as TreeInfo,
} from '../contracts/view.ts'
import { Failure, Modal, Mark, Select, CheckSummary, basename, blockerNames, phases } from './ui.tsx'
import { Canvas, DiagramLinks, threadKey, initialViewport, type Viewport } from './Canvas.tsx'
import { names, Tree } from './Tree.tsx'
import { Reviews } from './Reviews.tsx'
import { Embedded } from './Embedded.tsx'
import { Recovery } from './Recovery.tsx'
import { Evolution } from './Evolution.tsx'
import { NewDraft, Editor, Handoff, type Editing } from './Editors.tsx'
import css from './app.module.css'

type Location = {
  id: string
  path: string
  viewport?: Viewport
  selection?: string[]
  active?: string
  stepDigests?: Record<string, string>
}
type Snapshot = {
  tree: TreeInfo
  status: Status
  p: ProposalState | null
  d: Diagram | null
  fallback?: 'invalid' | 'cleared'
}
type CheckResult =
  | Report
  | {
      target: Report
      formal?: Report
      passed: boolean
      readyForArchive: boolean
      phase: string
      blockers: string[]
      emptyDeletion: boolean
      deletedDiagrams?: string[]
    }
const expiredMessage = '会话已过期，请重新运行 arch-model open 打开看板。'
type Tab = 'diagram' | 'source' | 'diff'
const emptyLocation = { id: '', path: '' }
function Changes({
  d,
  p,
  git,
}: {
  d: Diagram
  p: ProposalState | null
  git?: { head?: string; status: string; entries: Difference[] }
}) {
  const file = git?.entries.find((e) => e.path === d.path)
  const [data, setData] = useState<Difference>()
  const [error, setError] = useState('')
  useEffect(() => {
    let stale = false
    setData(undefined)
    setError('')
    void (async () => {
      const change = p
        ? await api<Difference>('get_diff', { path: d.path, proposalId: p.id })
        : await api<{ entries: Difference[]; message?: string; status: string }>('get_diff', {
            path: d.path,
          }).then((r) => {
            if (!r.entries.length) throw Error(r.message ?? '没有可用的 Git 基线')
            return r.entries[0]
          })
      if (!stale) setData(change)
    })().catch((e) => {
      if (!stale) setError(e.message)
    })
    return () => {
      stale = true
    }
  }, [
    d.revision,
    p?.id,
    p?.proposalRevision,
    git?.head,
    git?.status,
    file?.index,
    file?.worktree,
    file?.from,
  ])
  if (error || !data) return <div className="empty">{error || '加载差异…'}</div>
  return (
    <div className="code-view">
      <div className="row diff-title">
        {p ? '正式图 → 候选图' : 'Git HEAD → 工作树'} · {data.fileStatus}
        {data.from && (
          <span>
            {data.from} → {data.path}
          </span>
        )}
        {data.conflict && <span className="warning">合并冲突</span>}
        {data.index && (
          <span>
            暂存 {data.index} / 工作区 {data.worktree}
          </span>
        )}
      </div>
      {data.error ? (
        <div className="empty">{data.error}</div>
      ) : data.fileStatus === 'unchanged' ? (
        <div className="empty">图谱正文没有差异</div>
      ) : (
        data.lines.map((l, index) => (
          <div key={index} className={'code-line ' + l.type}>
            <span>{l.oldLine}</span>
            <span>{l.newLine}</span>
            <pre>
              {l.type === 'add' ? '+ ' : l.type === 'del' ? '- ' : '  '}
              {l.text}
            </pre>
          </div>
        ))
      )}
    </div>
  )
}
export function App() {
  const [data, setData] = useState<Snapshot>()
  const [location, setLocation] = useState<Location>(emptyLocation)
  const [history, setHistory] = useState<{ past: Location[]; future: Location[] }>({ past: [], future: [] })
  const [tab, setTab] = useState<Tab>('diagram'),
    [side, setSide] = useState<'review' | 'design'>('review')
  const [selection, setSelection] = useState<string[]>([]),
    [active, setActive] = useState('')
  const [showClosed, setClosed] = useState(false)
  const [left, setLeft] = useState(innerWidth > 850),
    [right, setRight] = useState(innerWidth > 1000),
    [full, setFull] = useState(false)
  const [offline, setOffline] = useState(false),
    [expired, setExpired] = useState(false),
    [busy, setBusy] = useState(false),
    [awaitingSnapshot, setAwaitingSnapshot] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('')
  const [counter, setCounter] = useState(0)
  const [embedded, setEmbedded] = useState(false),
    [agent, setAgent] = useState(false)
  const [recovery, setRecovery] = useState(false)
  const [createDraft, setDraft] = useState(false),
    [editor, setEditor] = useState<Editing>(),
    [handoff, setHandoff] = useState(false)
  const [failure, setFailure] = useState('')
  const [reports, setReports] = useState<CheckResult>()
  const [git, setGit] = useState<{ status: string; head?: string; entries: Difference[] }>()
  const [deleted, setDeleted] = useState<Difference>()
  const generation = useRef(0)
  const viewport = useRef<Viewport>(initialViewport)
  const arriving = useRef<Location | undefined>(undefined)
  const refresh = useCallback(() => setCounter((n) => n + 1), [])
  const d = data?.d ?? null,
    p = data?.p ?? null
  const here = { id: location.id, path: d?.path ?? location.path }
  const bookmark = (): Location => ({
    ...here,
    viewport: viewport.current,
    selection,
    active,
    stepDigests: d?.stepDigests,
  })
  const fallback = data?.fallback
  const disconnected = offline || expired
  const disabled = busy || awaitingSnapshot || disconnected || !!fallback || !!data?.status.recoveryRequired
  useEffect(() => {
    if (expired) return
    const expire = () => setExpired(true)
    window.addEventListener('arch-session-expired', expire)
    const events = new EventSource(
      '/api/v1/events' + (location.id ? '?proposalId=' + encodeURIComponent(location.id) : ''),
    )
    let last = -1
    events.onopen = () => {
      last = -1
      setAwaitingSnapshot(true)
      setOffline(false)
      refresh()
      void request<{ enabled: boolean }>('/api/v1/agent')
        .then((r) => {
          setEmbedded(r.enabled)
          window.dispatchEvent(new Event('arch-agent'))
        })
        .catch(() => setEmbedded(false))
    }
    events.addEventListener('agent', (e) => {
      window.dispatchEvent(new Event('arch-agent'))
      const item = JSON.parse(e.data)
      if (item.type === 'approval') setNotice('会话有工具审批，请打开 Codex 会话核对。')
    })
    events.onerror = (e) => {
      if (e instanceof MessageEvent) {
        const notice = JSON.parse(e.data)
        if (notice.proposalId !== (location.id || null)) return
        if (notice.candidateInvalid || notice.candidateCleared) setAwaitingSnapshot(true)
        refresh()
      } else {
        setOffline(true)
        // EventSource hides HTTP status. One normal request distinguishes
        // a lost session after a restart from a transient network outage.
        void request('/api/v1/session').catch(() => {})
      }
    }
    events.addEventListener('status-invalidated', (e) => {
      const update = JSON.parse(e.data)
      if (update.proposalId !== (location.id || null) || update.sequence <= last) return
      last = update.sequence
      refresh()
    })
    window.addEventListener('focus', refresh)
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') setFull(false)
    }
    window.addEventListener('keydown', escape)
    return () => {
      events.close()
      window.removeEventListener('arch-session-expired', expire)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('keydown', escape)
    }
  }, [location.id, refresh, expired])
  useEffect(() => {
    // The selected proposal can disappear before its write response arrives.
    // Coalesce focus and SSE updates until the action has chosen its next view.
    if (busy || expired) return
    const controller = new AbortController()
    const { signal } = controller
    const token = ++generation.current
    const recent = () => token === generation.current
    const load = async () => {
      const status = await api<Status>('get_status', {}, signal)
      if (!recent()) return
      // Stay subscribed to the selected ID. A formal preview must never
      // become a writable formal view without an explicit switch.
      const missing = location.id && !status.items.some((item) => item.id === location.id)
      const fallback = missing
        ? status.errors.some((item) => item.id === location.id || item.id === '.evolve')
          ? 'invalid'
          : 'cleared'
        : undefined
      const proposalId = fallback ? null : location.id || null
      const [tree, proposal] = await Promise.all([
        api<TreeInfo>('get_tree', { proposalId }, signal),
        proposalId ? api<ProposalState>('proposal_progress', { proposalId }, signal) : null,
      ])
      if (!recent()) return
      const files = tree.diagrams
      const path =
        files.some((f) => f.path === location.path) || tree.deleted.includes(location.path)
          ? location.path
          : (files.find((f) => f.kind === 'OVERVIEW')?.path ?? files[0]?.path ?? tree.deleted[0])
      const diagram = path ? await api<Diagram>('get_diagram', { path, proposalId }, signal) : null
      if (!recent()) return
      if (
        tree.revision !== status.revision ||
        (proposal && tree.proposalRevision !== proposal.proposalRevision) ||
        (diagram &&
          !diagram.deleted &&
          files.find((f) => f.path === diagram.path)?.revision !== diagram.revision)
      ) {
        refresh()
        return
      }
      setData({ tree, status, d: diagram, p: proposal, fallback })
      if (fallback) {
        setHandoff(false)
        setReports(undefined)
        setSide('review')
      }
      setAwaitingSnapshot(false)
      const valid = (where: Location) => !where.id || status.items.some((item) => item.id === where.id)
      setHistory((old) =>
        old.past.every(valid) && old.future.every(valid)
          ? old
          : { past: old.past.filter(valid), future: old.future.filter(valid) },
      )
      const target = arriving.current
      const same = target
        ? target.path === diagram?.path
        : d?.path === diagram?.path && d?.proposalId === diagram?.proposalId
      if (target) viewport.current = same && target.viewport ? target.viewport : initialViewport
      const stamps = target ? target.stepDigests : d?.stepDigests
      setSelection((old) =>
        same
          ? (target ? (target.selection ?? []) : old).filter(
              (k) =>
                diagram?.anchors?.includes(k) &&
                (!k.startsWith('#') || (!!stamps?.[k] && stamps[k] === diagram.stepDigests?.[k])),
            )
          : [],
      )
      setActive((old) => {
        const key = target ? target.active : old
        return same && key && diagram?.reviews.some((r) => threadKey(r) === key) ? key : ''
      })
      arriving.current = undefined
      setError('')
      if (status.transactionPending) {
        setGit(undefined)
        setDeleted(undefined)
        setTab((old) => (old === 'diff' ? 'source' : old))
      } else if (!proposalId)
        void api<{ status: string; head?: string; entries: Difference[] }>('get_diff', {}, signal)
          .then((r) => {
            if (recent()) setGit(r)
          })
          .catch(() => {
            if (recent()) setGit(undefined)
          })
    }
    void load().catch((e) => {
      if (recent()) {
        if (e.code === 'CANDIDATE_INVALID' && location.id) {
          setAwaitingSnapshot(true)
          refresh()
        } else setError(e.message)
      }
    })
    return () => {
      generation.current++
      controller.abort()
    }
  }, [location, counter, busy, expired])
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => setNotice(''), 3000)
    return () => clearTimeout(id)
  }, [notice])
  function clear() {
    setSelection([])
    setActive('')
  }
  function jump(where: Location) {
    arriving.current = where
    generation.current++
    clear()
    setDeleted(undefined)
    if (where.id !== here.id) {
      setData(undefined)
      setSide(where.id ? 'design' : 'review')
    }
    setLocation(where)
    setTab('diagram')
    if (innerWidth <= 850) setLeft(false)
  }
  function go(path: string, id = here.id) {
    if (path !== here.path || id !== here.id) setHistory({ past: [...history.past, bookmark()], future: [] })
    jump({ path, id })
  }
  const choose = (id: string) => go(here.path, id)
  async function perform(job: () => Promise<unknown>, success: string) {
    if (busy || disconnected || (fallback && !recovery)) return false
    generation.current++
    setBusy(true)
    setError('')
    setFailure('')
    try {
      await job()
      // A successful write can precede the refreshed diagram and proposal.
      // Keep follow-up edits disabled until both belong to the new snapshot.
      setAwaitingSnapshot(true)
      setNotice(success)
      refresh()
      return true
    } catch (e) {
      setFailure((e as Error).message)
      if ((e as { status?: number }).status === 409) refresh()
      return false
    } finally {
      setBusy(false)
    }
  }
  async function check() {
    await perform(async () => {
      const result = await api<CheckResult>(here.id ? 'proposal_check' : 'diagram_check', {
        proposalId: here.id || null,
      })
      setReports(result)
    }, '校验完成')
  }
  async function work(path: string) {
    if (!p) return
    const entry = p.entries.find((e) => e.path === path)
    if (!entry || entry.conflict) return
    try {
      const doc = entry.current === null ? undefined : await api<Diagram>('get_diagram', { path })
      setEditor({ doc, proposal: p, implement: true, initialPath: path, remove: entry.mode === 'delete' })
    } catch (e) {
      setFailure((e as Error).message)
    }
  }
  function focus(t: Review) {
    setActive(threadKey(t))
    setSelection(t.targets.filter((k) => k !== 'diagram' && !t.unbound.includes(k)))
    setRight(true)
    setSide('review')
    setFull(false)
  }
  function select(id: string, extend: boolean, range: boolean) {
    setActive('')
    if (!id) {
      clear()
      return
    }
    const last = selection.at(-1)
    if (range && id.startsWith('#') && last?.startsWith('#')) {
      const a = Number(last.slice(1)),
        b = Number(id.slice(1))
      setSelection(
        Array.from({ length: Math.min(Math.abs(b - a) + 1, 200) }, (_, i) => '#' + (Math.min(a, b) + i)),
      )
    } else
      setSelection(
        extend ? (selection.includes(id) ? selection.filter((s) => s !== id) : [...selection, id]) : [id],
      )
    if (!full) {
      setSide('review')
      setRight(true)
    }
  }
  if (!data)
    return (
      <main className={css.app}>
        <div className="splash">
          <Mark />
          {expired ? expiredMessage : error || '正在读取架构…'}
          {error && !expired && <button onClick={() => jump(emptyLocation)}>返回正式图</button>}
        </div>
      </main>
    )
  const { tree, status } = data,
    project = status.projectRoot.split(/[\\/]/).at(-1)
  const openCount = d?.reviews.filter((r) => r.status === 'open').length ?? 0
  const changed = p
    ? p.remaining
    : (git?.entries ?? []).filter((e) => e.fileStatus !== 'unchanged').map((e) => e.path)
  return (
    <Failure.Provider
      value={
        expired
          ? expiredMessage
          : offline
            ? '连接中断，恢复后请核对版本'
            : fallback && !recovery
              ? '候选方案不可用，当前为只读预览。'
              : failure
      }
    >
      <main className={css.app}>
        {!full && (
          <header className="appbar row">
            <div className="brand row">
              <Mark />
              Arch Model
            </div>
            <i />
            <div className="project row" title={status.projectRoot}>
              <FolderOpen />
              <b>{project}</b>
            </div>
            <div className="switch row">
              <GitBranch />
              <Select
                label="当前视图"
                value={location.id}
                options={{
                  '': '正式架构',
                  ...(fallback ? { [location.id]: location.id + ' · 正式图预览' } : {}),
                  ...Object.fromEntries(status.items.map((item) => [item.id, item.title])),
                }}
                onChange={choose}
              />
            </div>
            <div className="spacer" />
            {embedded && !disconnected && !fallback && (
              <button title="Codex 会话" onClick={() => setAgent(true)}>
                <Bot />
              </button>
            )}
            <button disabled={disconnected} title="归档与恢复" onClick={() => setRecovery(true)}>
              <Archive />
            </button>
            <button disabled={expired} title="重新读取" onClick={refresh}>
              <RefreshCw className={busy ? 'spin' : ''} />
            </button>
            <button
              className="outlined"
              disabled={disconnected || !!fallback || busy || status.transactionPending}
              onClick={() => void check()}
              title="校验图谱"
            >
              <CheckCheck />
              校验
            </button>
            <button
              className="primary"
              disabled={disabled || !d || !!d.deleted}
              onClick={() => setHandoff(true)}
              title="交接给 Agent"
            >
              交接给 Agent
              <ArrowUpRight />
            </button>
          </header>
        )}
        {fallback && (
          <div className="banner row" role="alert">
            <CircleAlert />
            候选方案 {location.id} {fallback === 'invalid' ? '已损坏，需要恢复' : '已移除'}
            。当前仅预览正式图，禁止编辑。
            <button onClick={() => choose('')}>返回正式图</button>
          </div>
        )}
        {(failure ||
          error ||
          status.configError ||
          (!fallback && status.recoveryRequired) ||
          disconnected) && (
          <div className="banner row">
            <CircleAlert />
            {expired
              ? expiredMessage
              : failure ||
                error ||
                status.configError ||
                (offline
                  ? '连接中断，重连后请核对版本'
                  : status.transactionPending
                    ? '有未完成的写入，请在“归档与恢复”中核对。'
                    : '存在状态不明的方案，需要恢复')}
            {!expired && (failure || error) && (
              <button
                onClick={() => {
                  setError('')
                  setFailure('')
                }}
              >
                <X />
              </button>
            )}
          </div>
        )}
        <div className={'workspace ' + (full ? 'full' : '')}>
          {left && !full && (
            <Tree
              tree={tree}
              current={here.path}
              changed={changed}
              p={p}
              status={status}
              onOpen={(path) => go(path)}
              onView={choose}
              disabled={disabled || !status.initialized}
              create={() => setEditor({ proposal: p })}
              draft={() => setDraft(true)}
            />
          )}
          <section className="stage">
            <header className="toolbar row">
              <button
                title="切换目录"
                onClick={() => {
                  setLeft(!left)
                  if (innerWidth <= 850) setRight(false)
                }}
              >
                <PanelLeft />
              </button>
              <button
                title="后退"
                disabled={!history.past.length}
                onClick={() => {
                  jump(history.past.at(-1)!)
                  setHistory({ past: history.past.slice(0, -1), future: [bookmark(), ...history.future] })
                }}
              >
                <ArrowLeft />
              </button>
              <button
                title="前进"
                disabled={!history.future.length}
                onClick={() => {
                  jump(history.future[0])
                  setHistory({ past: [...history.past, bookmark()], future: history.future.slice(1) })
                }}
              >
                <ArrowRight />
              </button>
              <div className="crumb row">
                {d?.path.split('/').map((part, i) => (
                  <React.Fragment key={i}>
                    {i > 0 && <ChevronRight />}
                    <span>{part}</span>
                  </React.Fragment>
                ))}
              </div>
              <div className="spacer" />
              {d && (
                <button
                  disabled={disabled || !!d.deleted || !!(p && p.phase !== 'Draft')}
                  title="编辑图谱"
                  onClick={() => setEditor({ doc: d, proposal: p })}
                >
                  <SquarePen />
                </button>
              )}
              <button
                title="切换侧栏"
                onClick={() => {
                  setRight(!right)
                  if (innerWidth <= 850) setLeft(false)
                }}
              >
                <PanelRight />
              </button>
            </header>
            {d ? (
              <>
                <div className="stage-nav row">
                  <div className="row tabs">
                    <button className={tab === 'diagram' ? 'selected' : ''} onClick={() => setTab('diagram')}>
                      <Network />
                      图形
                    </button>
                    <button className={tab === 'source' ? 'selected' : ''} onClick={() => setTab('source')}>
                      <FileCode2 />
                      源码
                    </button>
                    <button
                      disabled={status.transactionPending}
                      className={tab === 'diff' ? 'selected' : ''}
                      onClick={() => setTab('diff')}
                    >
                      <GitCompare />
                      差异
                    </button>
                  </div>
                  <div className="spacer" />
                  <span className="kind">{names[d.kind] ?? '架构图'}</span>
                </div>
                {tab === 'diff' && !status.transactionPending ? (
                  <Changes d={d} p={p} git={p ? undefined : git} />
                ) : tab === 'source' || d.deleted ? (
                  <div className="code-view">
                    {d.deleted && <p className="warning">计划删除 · 原始正文只读</p>}
                    {(d.body ?? d.previous ?? '').split('\n').map((line, i) => (
                      <div className="code-line" key={i}>
                        <span>{i + 1}</span>
                        <pre>{line}</pre>
                      </div>
                    ))}
                    {d.issues?.map((i) => (
                      <p className="warning" key={i.line}>
                        L{i.line} {i.message}
                      </p>
                    ))}
                  </div>
                ) : (
                  <Canvas
                    key={JSON.stringify([d.proposalId, d.path])}
                    viewport={viewport}
                    diagram={d}
                    selection={selection}
                    select={select}
                    active={active}
                    showClosed={showClosed}
                    open={(path) => go(path)}
                    focus={focus}
                    full={full}
                    showLinks={!right || full}
                    onFull={() => setFull(!full)}
                  />
                )}
              </>
            ) : (
              <div className="empty">
                <Network />
                <h2>{status.initialized ? '创建第一张架构图' : '初始化项目架构'}</h2>
                <p>
                  {status.initialized
                    ? '从描述现有系统的 Mermaid 图开始。'
                    : '将在 ' + project + ' 目录下创建 .arch。'}
                </p>
                <button
                  className="primary"
                  disabled={disabled}
                  onClick={() =>
                    status.initialized
                      ? setEditor({ proposal: p })
                      : void perform(() => request('/api/v1/init', 'POST', '{}'), '已初始化')
                  }
                >
                  <Plus />
                  {status.initialized ? '新建架构图' : '初始化'}
                </button>
              </div>
            )}
          </section>
          {right && !full && (
            <aside className="inspector">
              <div className="row right-tabs">
                <button className={side === 'review' ? 'selected' : ''} onClick={() => setSide('review')}>
                  <MessagesSquare />
                  批注 <b>{openCount}</b>
                </button>
                <button className={side === 'design' ? 'selected' : ''} onClick={() => setSide('design')}>
                  <GitBranch />
                  演进
                </button>
                <div className="spacer" />
                <button title="关闭侧栏" onClick={() => setRight(false)}>
                  <X />
                </button>
              </div>
              {d && <DiagramLinks key={d.path} diagram={d} open={(path) => go(path)} />}
              {side === 'design' ? (
                <Evolution
                  key={p?.id}
                  p={p}
                  status={status}
                  perform={perform}
                  draft={() => setDraft(true)}
                  go={(path) => go(path)}
                  choose={choose}
                  disabled={disabled}
                  work={(path) => void work(path).catch((e) => setError(e.message))}
                />
              ) : d ? (
                <Reviews
                  key={here.id + '/' + d.path}
                  d={d}
                  p={p}
                  active={active}
                  showClosed={showClosed}
                  setClosed={setClosed}
                  disabled={disabled}
                  selection={selection}
                  clear={clear}
                  focus={focus}
                  formal={() => choose('')}
                  perform={perform}
                />
              ) : (
                <div className="empty">选择一张图以查看批注</div>
              )}
            </aside>
          )}
        </div>
        {!full && (
          <footer className="statusbar row">
            <span className={'live ' + (disconnected ? 'off' : '')} />
            {expired ? '会话已过期' : offline ? '已离线' : '已连接'}
            <i />
            {tree.diagrams.length} 张图
            <button
              disabled={status.transactionPending}
              onClick={() =>
                setReports(
                  p
                    ? {
                        target: p.targetCheck,
                        formal: p.formalCheck,
                        emptyDeletion: p.emptyDeletion,
                        deletedDiagrams: p.meta.deletedDiagrams,
                        passed: p.checksPassed,
                        phase: p.phase,
                        blockers: p.blockers,
                        readyForArchive: p.available.includes('archive'),
                      }
                    : undefined,
                )
              }
            >
              {status.transactionPending
                ? '待恢复'
                : p
                  ? '待实施 ' + p.remaining.length + ' 张'
                  : git?.status === 'available'
                    ? 'Git 变更 ' + changed.length
                    : 'Git · ' +
                      (git?.status === 'unborn'
                        ? '尚无提交'
                        : git?.status === 'no-repository'
                          ? '未启用'
                          : git?.status === 'unavailable'
                            ? '不可用'
                            : '读取中')}
            </button>
            {!p &&
              git?.entries
                .filter((e) => e.fileStatus === 'deleted')
                .map((e) => (
                  <button
                    key={e.path}
                    onClick={() =>
                      void api<{ entries: Difference[] }>('get_diff', { path: e.path }).then((r) =>
                        setDeleted(r.entries[0]),
                      )
                    }
                  >
                    已删除 {basename(e.path)}
                  </button>
                ))}
            <span className="spacer" />
            <span className="hint">Ctrl 多选 · Shift 选择时序范围 · 滚轮缩放</span>
          </footer>
        )}
        {busy && (
          <div className="busy">
            <LoaderCircle className="spin" />
          </div>
        )}
        {notice && (
          <div className="toast row" role="status">
            <ClipboardCheck />
            {notice}
          </div>
        )}
        {agent && !disconnected && !fallback && (
          <Modal title="Codex 会话" close={() => setAgent(false)}>
            <Embedded />
          </Modal>
        )}
        {recovery && (
          <Recovery close={() => setRecovery(false)} perform={perform} choose={choose} status={status} />
        )}
        {reports && (
          <Modal title="图谱校验" close={() => setReports(undefined)}>
            {'target' in reports ? (
              <>
                <p>
                  <b>验收范围校验{reports.passed ? '通过' : '未通过'}</b> · {phases[reports.phase]} ·{' '}
                  {reports.readyForArchive ? '可归档' : '尚不可归档'}
                </p>
                {reports.emptyDeletion && (
                  <p>
                    显式空目标，按删除清单核对基线与剩余图谱。计划删除 {reports.deletedDiagrams?.join('、')}
                  </p>
                )}
                {reports.blockers.length > 0 && (
                  <p>{reports.blockers.map((b) => blockerNames[b] ?? b).join('、')}</p>
                )}
                <CheckSummary report={reports.target} />
                {reports.formal && <CheckSummary report={reports.formal} />}
              </>
            ) : (
              <CheckSummary report={reports} />
            )}
          </Modal>
        )}
        {editor && (
          <Editor
            editing={editor}
            disabled={disabled}
            close={() => setEditor(undefined)}
            perform={perform}
            go={(path) => go(path)}
          />
        )}
        {createDraft && (
          <NewDraft
            initial={here.path.includes('/') ? here.path.split('/')[0] : here.path}
            status={status}
            perform={perform}
            close={() => setDraft(false)}
            choose={choose}
          />
        )}
        {handoff && d && (
          <Handoff
            files={tree.diagrams}
            d={d}
            p={p}
            selection={selection}
            perform={perform}
            close={() => setHandoff(false)}
          />
        )}
        {deleted && (
          <Modal title={'已删除 · ' + deleted.path} close={() => setDeleted(undefined)} wide>
            <pre>{deleted.base}</pre>
          </Modal>
        )}
      </main>
    </Failure.Provider>
  )
}

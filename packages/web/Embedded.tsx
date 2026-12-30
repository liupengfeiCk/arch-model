import { useEffect, useState } from 'react'
import type { AgentSnapshot, EmbeddedRequest } from '../contracts/embedded.ts'
import type { HandoffTask } from '../../integrations/handoff.ts'
import { request } from './api.ts'

export function Embedded({ task, note }: { task?: HandoffTask; note?: string }) {
  const [info, set] = useState<AgentSnapshot>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [threadId, setThreadId] = useState('')
  const [lastSend, setLastSend] = useState('')
  const endpoint = '/api/v1/agent'
  useEffect(() => {
    let active = true,
      version = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = () => {
      timer = undefined
      const current = ++version
      void request<AgentSnapshot>(endpoint)
        .then((v) => {
          if (active && version === current) set(v)
        })
        .catch((e) => {
          if (active) setError(e.message)
        })
    }
    function update() {
      timer ??= setTimeout(refresh, 120)
    }
    refresh()
    window.addEventListener('arch-agent', update)
    return () => {
      active = false
      clearTimeout(timer)
      window.removeEventListener('arch-agent', update)
    }
  }, [])
  async function run(command: EmbeddedRequest) {
    if (busy) return
    setError('')
    setBusy(true)
    try {
      const next = await request<AgentSnapshot>(endpoint, 'POST', JSON.stringify(command))
      set(next)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  if (!info?.enabled) return error ? <p className="warning">{error}</p> : null
  const session = info.session
  const key = task?.taskId + '-' + session?.threadId + '-' + note
  return (
    <details className="embedded" open={!task}>
      <summary>Codex 内嵌会话</summary>
      <p>
        新建或恢复会话时启动本机
        Codex。发送会将任务交给已配置的模型。这里的工具审批仅对本次请求生效，架构方案仍需单独批准。
      </p>
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
      {!session?.turnId && (
        <div className="row">
          {task && (
            <button
              className="outlined"
              disabled={busy}
              onClick={() => void run({ action: 'start', taskId: task.taskId })}
            >
              新建会话
            </button>
          )}
          {!!info.threads.length && (
            <>
              <select aria-label="选择会话" value={threadId} onChange={(e) => setThreadId(e.target.value)}>
                <option value="">选择本项目会话</option>
                {info.threads.map((id) => (
                  <option key={id}>{id}</option>
                ))}
              </select>
              <button disabled={busy || !threadId} onClick={() => void run({ action: 'resume', threadId })}>
                恢复
              </button>
            </>
          )}
        </div>
      )}
      {session && (
        <p className="mono">
          {session.threadId} · {session.access}
        </p>
      )}
      <div className="transcript">
        {info.events.map((e, i) => {
          if (e.type === 'answered') return null
          if (e.type === 'approval')
            return (
              <section key={e.requestId}>
                <h3>Codex 请求{e.title}</h3>
                <pre>{e.details}</pre>
                {!e.allow && <p>无法完整显示本次请求的范围，仅允许拒绝。</p>}
                <button
                  disabled={busy}
                  onClick={() =>
                    void run({
                      action: 'respond',
                      threadId: e.threadId,
                      requestId: e.requestId,
                      accept: false,
                    })
                  }
                >
                  拒绝
                </button>
                <button
                  className="outlined"
                  disabled={busy || !e.allow}
                  onClick={() =>
                    void run({
                      action: 'respond',
                      threadId: e.threadId,
                      requestId: e.requestId,
                      accept: true,
                    })
                  }
                >
                  仅允许这次
                </button>
              </section>
            )
          return (
            <div key={i} className={e.type}>
              {e.type === 'thread'
                ? e.state === 'ready'
                  ? '会话已就绪'
                  : '已恢复，上次回合 ' + (e.lastTurn ?? '未知')
                : e.type === 'turn'
                  ? '回合 · ' + e.status
                  : e.type === 'disconnected'
                    ? e.reason
                    : e.text}
            </div>
          )
        })}
      </div>
      {session?.turnId ? (
        <button
          className="outlined"
          disabled={busy}
          onClick={() => void run({ action: 'interrupt', threadId: session.threadId })}
        >
          中断本回合
        </button>
      ) : (
        session &&
        task &&
        note && (
          <button
            className="primary"
            disabled={busy || !note.trim() || lastSend === key}
            onClick={() => {
              if (!window.confirm('确认发送通用任务文本给此 Codex 会话？请先核对当前模式和上次回合状态。'))
                return
              setLastSend(key)
              void run({ action: 'send', threadId: session.threadId, taskId: task.taskId, note })
            }}
          >
            发送当前任务
          </button>
        )
      )}
    </details>
  )
}

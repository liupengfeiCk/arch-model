import { useState, useEffect } from 'react'
import { api, write } from './api.ts'
import { Modal } from './ui.tsx'
import type { Perform } from './Evolution.tsx'
import type { Status } from '../contracts/view.ts'
import { ExportBundle, Migrate, RestoreDraft } from './Transfers.tsx'

interface RecoveryList {
  broken: { id: string; message: string; blocked: boolean; kind: string; isolatable?: boolean }[]
  conflicting: { id: string; title: string; scope: string[] }[]
  recoveryError?: string
  pending?: string
  direction?: 'continue' | 'rollback'
  changes: {
    zone: string
    path: string
    status: string
    previous: string
    expected: string
    actual: string
  }[]
  archives: {
    archiveId?: string
    previewDigest?: string
    restorable?: boolean
    backupId?: string
    proposalId: string
    terminal: string
    date?: string
    error?: string
    folder?: string
  }[]
}
export function Recovery({
  close,
  perform,
  choose,
  status,
}: {
  status: Status
  close: () => void
  perform: Perform
  choose: (id: string) => void
}) {
  const [data, setData] = useState<RecoveryList>()
  const [error, setError] = useState('')
  const [selected, setSelected] = useState('')
  const [purge, setPurge] = useState('')
  const [source, setSource] = useState('')
  const done = (id: string) => {
    close()
    choose(id)
  }
  const [isolation, setIsolation] = useState<{
    proposalId: string
    previewDigest: string
    files: string[]
    restorable: boolean
    pause: string[]
  }>()
  useEffect(() => {
    let stale = false
    void api<RecoveryList>('recovery_list')
      .then((v) => {
        if (!stale) setData(v)
      })
      .catch((e) => {
        if (!stale) setError(e.message)
      })
    return () => {
      stale = true
    }
  }, [])
  const actions = { continue: '继续写入', rollback: '回滚本次写入' }
  const terminal: Record<string, string> = {
    Archived: '已归档',
    Aborted: '已中止',
    Discarded: '已放弃',
    Superseded: '已替换',
    LegacyBackup: '旧版备份',
    Isolated: '已隔离',
  }
  const conflict = data?.changes.some((c) => c.status === 'conflict')
  const available = !!data && !data.pending && !data.recoveryError
  const writable = available && !status.recoveryRequired && status.initialized
  return (
    <Modal title="归档与恢复" close={close} wide>
      {!data && <p>{error || '正在读取归档…'}</p>}
      {data && (
        <>
          {data.recoveryError && (
            <p role="alert" className="warning">
              {data.recoveryError}
            </p>
          )}
          {data.pending && (
            <>
              <h3>中断的操作</h3>
              <p className="mono">{data.pending}</p>
              {data.changes.map((c) => (
                <details key={c.zone + '/' + c.path}>
                  <summary>
                    {c.status} · {c.path}
                  </summary>
                  <p className="mono">
                    原始摘要 {c.previous}
                    <br />
                    预期摘要 {c.expected}
                    <br />
                    当前摘要 {c.actual}
                  </p>
                </details>
              ))}
              {conflict ? (
                <p className="warning">发现第三方修改。请先保全现场并核对文件，恢复操作不会覆盖外部编辑。</p>
              ) : (
                <footer>
                  {Object.entries(actions)
                    .filter(([name]) => !data.direction || name === data.direction)
                    .map(([action, label]) => (
                      <button
                        key={action}
                        onClick={async () => {
                          if (
                            window.confirm('确认' + label + '？') &&
                            (await perform(
                              () =>
                                write('recovery_action', {
                                  archiveId: data.pending,
                                  action,
                                  confirmed: true,
                                }),
                              '操作已恢复',
                            ))
                          ) {
                            close()
                            choose('')
                          }
                        }}
                      >
                        {label}
                      </button>
                    ))}
                </footer>
              )}
            </>
          )}
          {data.conflicting.length > 0 && (
            <p className="warning">检测到多个活动方案。逐项核对后，隔离冲突项会暂停剩余授权。</p>
          )}
          {[
            ...data.broken,
            ...data.conflicting.map((p) => ({
              id: p.id,
              message: p.title + ' · ' + p.scope.join(', '),
              kind: 'conflict',
              isolatable: true,
            })),
          ].map((item) => (
            <section key={item.id} className="archive-item">
              <p className="warning">
                {item.id} · {item.message}
              </p>
              {item.kind === 'unknown-version' && <p>未知版本，只读保留。请使用兼容版本处理。</p>}
              {item.kind === 'legacy' && available && (
                <Migrate perform={perform} done={done} proposalId={item.id} />
              )}
              {item.isolatable &&
                !data.pending &&
                !data.recoveryError &&
                (isolation?.proposalId === item.id ? (
                  <>
                    <p>
                      备份以下 {isolation.files.length} 个文件并移出活动目录，正式图保持原样。
                      {isolation.restorable ? '备份可恢复为新草案。' : '只能保存原始文件，无法自动还原草案。'}
                    </p>
                    <details>
                      <summary>核对备份内容</summary>
                      <pre>{isolation.files.join('\n')}</pre>
                    </details>
                    {!!isolation.pause.length && <p>同时暂停授权 · {isolation.pause.join('、')}</p>}
                    <button onClick={() => setIsolation(undefined)}>取消</button>
                    <button
                      onClick={async () => {
                        if (
                          await perform(
                            () =>
                              write('recovery_action', {
                                action: 'isolate',
                                proposalId: item.id,
                                previewDigest: isolation.previewDigest,
                                confirmed: true,
                              }),
                            '已隔离并备份 ' + item.id,
                          )
                        ) {
                          close()
                          choose('')
                        }
                      }}
                    >
                      确认备份并隔离 {item.id}
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() =>
                      void perform(
                        async () =>
                          setIsolation(
                            await write('recovery_action', {
                              action: 'isolate',
                              proposalId: item.id,
                              confirmed: true,
                            }),
                          ),
                        '请核对隔离范围',
                      )
                    }
                  >
                    预览隔离 {item.id}
                  </button>
                ))}
            </section>
          ))}
          {available && !!status.items.length && (
            <details className="archive-item">
              <summary>导出活动方案</summary>
              <label>
                要导出的方案
                <select value={source} onChange={(e) => setSource(e.target.value)}>
                  <option value="">选择方案</option>
                  {status.items.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} · {p.id}
                    </option>
                  ))}
                </select>
              </label>
              {source && <ExportBundle key={source} perform={perform} source={{ proposalId: source }} />}
            </details>
          )}
          {writable && (
            <details className="archive-item">
              <summary>导入共享包</summary>
              <RestoreDraft perform={perform} done={done} />
            </details>
          )}
          <h3>本机归档</h3>
          {!data.archives.length && <p>尚无归档。批准并验收方案后可在这里查看和恢复。</p>}
          {data.archives.map((entry, i) => (
            <section className="archive-item" key={entry.archiveId ?? entry.backupId ?? i}>
              {entry.error ? (
                <p className="warning">
                  {entry.folder} · {entry.error}
                </p>
              ) : (
                <>
                  <b>
                    {entry.proposalId} · {terminal[entry.terminal] ?? entry.terminal}
                  </b>
                  <p className="mono">{entry.archiveId ?? entry.backupId}</p>
                  {entry.date && <small>{new Date(entry.date).toLocaleString()}</small>}
                  {entry.restorable === false && <p>原始备份 · 无法自动还原</p>}
                  {entry.archiveId && available && entry.restorable !== false && (
                    <ExportBundle perform={perform} source={{ archiveId: entry.archiveId }} />
                  )}
                  {entry.archiveId &&
                    writable &&
                    entry.restorable !== false &&
                    (selected === entry.archiveId ? (
                      <RestoreDraft archiveId={entry.archiveId} perform={perform} done={done} />
                    ) : (
                      <button
                        onClick={() => {
                          setSelected(entry.archiveId!)
                          setPurge('')
                        }}
                      >
                        恢复为新草案
                      </button>
                    ))}
                  {entry.archiveId &&
                    writable &&
                    entry.previewDigest &&
                    (purge === entry.archiveId ? (
                      <>
                        <p className="warning">
                          将永久清理 {entry.proposalId}{' '}
                          的这份本机归档和备份内容，无法撤销。正式图与活动方案保持原样。
                        </p>
                        <button onClick={() => setPurge('')}>取消清理</button>
                        <button
                          className="danger"
                          onClick={async () => {
                            if (
                              await perform(
                                () =>
                                  write('recovery_action', {
                                    archiveId: entry.archiveId,
                                    action: 'purge',
                                    previewDigest: entry.previewDigest,
                                    confirmed: true,
                                  }),
                                '已清理所选归档',
                              )
                            )
                              close()
                          }}
                        >
                          确认永久清理
                        </button>
                      </>
                    ) : (
                      <button
                        onClick={() => {
                          setPurge(entry.archiveId!)
                          setSelected('')
                        }}
                      >
                        清理此归档
                      </button>
                    ))}
                </>
              )}
            </section>
          ))}
        </>
      )}
    </Modal>
  )
}

import { useEffect, useState } from 'react'
import type { Diagram, ProposalState, Review, Tree } from '../contracts/view.ts'
import { api, write } from './api.ts'
import { context, Modal } from './ui.tsx'
import type { Perform } from './Evolution.tsx'

type Props = { d: Diagram; p: ProposalState | null; thread: Review; perform: Perform; close: () => void }
export function ReviewActions({ d, p, thread, perform, close }: Props) {
  const [snapshot] = useState({ thread, d, p })
  const [tree, setTree] = useState<Tree>()
  const [destination, setDestination] = useState(d.path)
  const [doc, setDoc] = useState<Diagram>()
  const [anchors, setAnchors] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const inherited = thread.ownerProposalId !== (p?.id ?? null)
  const frozen = snapshot.d.revision !== d.revision || snapshot.p?.proposalRevision !== p?.proposalRevision
  const base = { path: d.path, ...context(p), expectedRevision: d.revision }
  const input = { ...base, reviewId: thread.id, expectedThreadDigest: thread.threadDigest, confirmed: true }
  useEffect(() => {
    let stale = false
    const view = { proposalId: p?.id }
    void api<Tree>('get_tree', view)
      .then((t) => {
        if (!stale) setTree(t)
      })
      .catch((e) => {
        if (!stale) setError(e.message)
      })
    return () => {
      stale = true
    }
  }, [p?.id])
  useEffect(() => {
    let stale = false
    setDoc(undefined)
    setError('')
    setAnchors('')
    if (destination && !inherited)
      void api<Diagram>('get_diagram', { path: destination, proposalId: p?.id })
        .then((t) => {
          if (!stale) setDoc(t)
        })
        .catch((e) => {
          if (!stale) setError(e.message)
        })
    return () => {
      stale = true
    }
  }, [destination, p?.id, inherited])
  async function submit(job: () => Promise<unknown>, message: string) {
    if (!frozen && (await perform(job, message))) close()
  }
  return (
    <Modal title={inherited ? '派生候选批注' : '管理批注'} close={close}>
      <p>
        {thread.id} · {thread.message}
      </p>
      {frozen && <p className="warning">讨论已经变化，请重新核对。</p>}
      {error && <p className="warning">{error}</p>}
      {inherited ? (
        <>
          <label>
            候选中的新问题
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <p>将在候选图中建立独立讨论，并保留正式图来源。</p>
          <footer>
            <button
              className="primary"
              disabled={frozen || !reason.trim()}
              onClick={() =>
                void submit(
                  () =>
                    write('review_add', {
                      ...base,
                      kind: thread.kind,
                      targets: thread.unbound.length ? ['diagram'] : thread.targets,
                      message: reason,
                      origin: {
                        ownerProposalId: thread.ownerProposalId,
                        path: thread.path,
                        reviewId: thread.id,
                        threadDigest: thread.threadDigest,
                      },
                    }),
                  '已派生候选讨论',
                )
              }
            >
              建立候选讨论
            </button>
          </footer>
        </>
      ) : (
        <>
          <label>
            迁移或重新定位
            <select aria-label="目标图" value={destination} onChange={(e) => setDestination(e.target.value)}>
              {d.deleted && (
                <option disabled value={d.path}>
                  请选择目标图
                </option>
              )}
              {tree?.diagrams.map((i) => (
                <option value={i.path} key={i.path}>
                  {i.path}
                </option>
              ))}
            </select>
          </label>
          {doc && !doc.deleted && (
            <>
              <label>
                目标锚点 · 逗号分隔
                <input placeholder="diagram" value={anchors} onChange={(e) => setAnchors(e.target.value)} />
              </label>
              <p className="mono">{doc.anchors.join(' · ')}</p>
              <button
                className="outlined"
                disabled={frozen || !anchors.trim()}
                onClick={() =>
                  void submit(
                    () =>
                      write('review_transfer', {
                        ...input,
                        destination,
                        destinationRevision: doc.revision,
                        targets: anchors
                          .split(',')
                          .map((s) => s.trim())
                          .filter(Boolean),
                      }),
                    '已更新讨论位置',
                  )
                }
              >
                确认迁移并保留回复
              </button>
            </>
          )}
          {!thread.testFailure && !(thread.kind === 'impl' && p?.governance === 'strict') && (
            <details>
              <summary>删除这条讨论</summary>
              <label>
                删除原因
                <input value={reason} onChange={(e) => setReason(e.target.value)} />
              </label>
              <button
                disabled={frozen || !reason.trim()}
                onClick={() => void submit(() => write('review_delete', { ...input, reason }), '已删除讨论')}
              >
                确认删除批注与所有回复
              </button>
            </details>
          )}
        </>
      )}
    </Modal>
  )
}

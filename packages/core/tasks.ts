import { Problem, ensure, type Args, type Request } from '../contracts/index.ts'
import { anchors } from './diagrams.ts'
import { governanceOf, type Model } from './model.ts'
import { digest, json, read, safeJoin, uid } from './paths.ts'
import { gitBinding } from './git.ts'
import { plan } from './plan.ts'
import { authorize, verifyVersion } from './policy.ts'
import type { Transaction } from './storage.ts'

function build(model: Model, a: Args<'task_create'>) {
  const target = model.view(a.proposalId)
  const p = target.proposal
  const t = p ? plan(model, p) : undefined
  const batch = p?.strict.batches.find((b) => b.state === 'active')
  ensure(
    new Set(a.diagrams.map((d) => d.path)).size === a.diagrams.length,
    'TASK_SCOPE',
    'Choose each diagram once',
  )
  ensure(
    a.mode === 'implement' || (!a.authorizationId && !a.batchId),
    'TASK_SCOPE',
    'Unexpected implementation credentials',
  )
  if (t) verifyVersion(t, a)
  if (a.mode === 'implement') {
    ensure(p && t, 'PROPOSAL_REQUIRED', 'Select an approved proposal')
    authorize(model, p, t, a)
    ensure(!a.batchId || batch?.id === a.batchId, 'TASK_STALE', 'Batch already closed', 409)
    ensure(
      a.diagrams.every((item) => t.changed.includes(item.path)),
      'TASK_SCOPE',
      'Only approved implementation paths may be assigned',
      403,
    )
  }
  if (a.mode === 'design') ensure(p && !p.life.approval, 'DRAFT_REQUIRED', 'Select a draft')
  const diagrams = a.diagrams.map((item) => {
    const d = target.get(item.path)
    ensure(
      d.revision === item.revision && item.nodeIds.every((n) => anchors(d.body).has(n)),
      'TASK_STALE',
      'Selection changed',
      409,
    )
    return {
      ...item,
      reviews: d.reviews.map(({ id, ownerProposalId, threadDigest }) => ({
        id,
        ownerProposalId,
        threadDigest,
      })),
    }
  })
  return {
    archRootId: model.ws.archRootId,
    rootInstance: model.ws.rootInstance,
    branch: gitBinding(model.ws),
    projectRoot: model.ws.projectRoot,
    proposalId: p?.id ?? null,
    mode: a.mode,
    governance: p ? governanceOf(model, p) : model.governance,
    proposalRevision: t?.proposalRevision,
    stateRevision: t?.stateRevision,
    targetDigest: t?.targetDigest,
    authorizationId: a.authorizationId,
    generation: a.mode === 'implement' ? p?.life.approval?.generation : undefined,
    batchId: a.mode === 'implement' ? batch?.id : undefined,
    implIds:
      a.mode === 'implement'
        ? t?.impl
            .filter(
              (r) =>
                a.diagrams.some((d) => d.path === r.origin.path) && (!batch || batch.implIds.includes(r.id)),
            )
            .map((r) => r.id)
        : undefined,
    diagrams,
  }
}
type Task = ReturnType<typeof build> & { taskId: string; expires: number }
const key = (id: string) => id + '.json'
export function createTask(model: Model, tx: Transaction, args: Args<'task_create'>) {
  const task: Task = {
    ...build(model, args),
    taskId: uid(),
    expires: Date.now() + 1000 * (args.ttlSeconds ?? 3600),
  }
  guardTask(tx, model, task)
  tx.set(key(task.taskId), json(task), 'tasks', null)
  return task
}
function guardTask(tx: Transaction, model: Model, task: Task) {
  tx.guard(() => {
    if (task.expires <= Date.now() || task.branch !== gitBinding(model.ws)) throw stale()
  })
}
export function getTask(model: Model, taskId: string) {
  try {
    const raw = read(safeJoin(model.ws.tasks, key(taskId)))
    ensure(raw, 'TASK_STALE', 'Unknown or revoked task', 409)
    const task: Task = JSON.parse(raw)
    ensure(task.expires > Date.now() && task.taskId === taskId, 'TASK_STALE', 'Expired task', 409)
    const current = build(model, { ...task, operationId: 'read', confirmed: true })
    ensure(digest({ ...task, ...current }) === digest(task), 'TASK_STALE', 'Task inputs changed', 409)
    return task
  } catch {
    throw stale()
  }
}
function stale() {
  return new Problem('TASK_STALE', 'Task changed. Regenerate the handoff.', 409)
}
export function restrictTask(model: Model, request: Request) {
  if (!('taskId' in request.args) || !request.args.taskId || request.op === 'task_revoke') return
  const task = getTask(model, request.args.taskId)
  const { op, args } = request
  ensure(task.mode !== 'read-only', 'TASK_READ_ONLY', 'This handoff is read only', 403)
  ensure(
    'proposalId' in args && task.proposalId === (args.proposalId ?? null),
    'TASK_STALE',
    'View must match handoff',
    409,
  )
  if ('path' in args)
    ensure(
      task.diagrams.some((d) => d.path === args.path),
      'TASK_SCOPE',
      'Diagram outside handoff',
      403,
    )
  const permitted =
    task.mode === 'design'
      ? ['proposal_write', 'diagram_write', 'review_add', 'review_reply']
      : task.mode === 'review'
        ? ['review_add', 'review_reply', 'review_resolve', 'evidence_submit']
        : [
            'diagram_write',
            'batch_start',
            'batch_complete',
            'batch_fail',
            'test_record',
            'review_reply',
            'review_resolve',
            'review_add',
          ]
  ensure(permitted.includes(op), 'TASK_SCOPE', 'Wrong handoff mode for operation', 403)
  const assigned = (path: string) => task.diagrams.some((d) => d.path === path)
  if (request.op === 'proposal_write') {
    const draft = model.proposal(request.args.proposalId)
    const before = draft.meta,
      after = { ...before, ...request.args.meta }
    const changed = new Set(request.args.inherit)
    for (const path of [...before.deletedDiagrams, ...after.deletedDiagrams])
      if (before.deletedDiagrams.includes(path) !== after.deletedDiagrams.includes(path)) changed.add(path)
    for (const decision of [...before.edgeDecisions, ...after.edgeDecisions]) {
      const prev = before.edgeDecisions.find((d) => d.id === decision.id)
      const next = after.edgeDecisions.find((d) => d.id === decision.id)
      if (!prev || !next || digest(prev) !== digest(next)) changed.add(decision.diagram)
    }
    const global = (meta: typeof before) => [
      meta.scope,
      meta.sourceScope,
      meta.tests,
      meta.governance,
      meta.documentationOnly,
      meta.emptyTarget,
    ]
    ensure(
      [...changed].every(assigned) && digest(global(before)) === digest(global(after)),
      'TASK_SCOPE',
      'A diagram handoff cannot change other diagrams or project-wide execution settings',
      403,
    )
  }
  if (request.op === 'evidence_submit') {
    const t = plan(model, model.proposal(request.args.proposalId))
    ensure(
      t.changed.every(assigned) && t.impl.every((i) => assigned(i.origin.path)),
      'TASK_SCOPE',
      'Review must cover all changed diagrams and work items',
      403,
    )
  }
  if (request.op === 'batch_start')
    ensure(
      request.args.implIds.every((id) => task.implIds?.includes(id)),
      'TASK_SCOPE',
      'Work item outside task',
      403,
    )
  if (request.op === 'batch_complete' || request.op === 'batch_fail' || request.op === 'test_record') {
    const active = model.proposal(request.args.proposalId).strict.batches.find((b) => b.state === 'active')
    ensure(
      active && active.implIds.every((id) => task.implIds?.includes(id)),
      'TASK_SCOPE',
      'A handoff covering only part of a batch cannot report results for the whole batch',
      403,
    )
  }
  if (task.mode === 'implement' && request.op === 'diagram_write')
    ensure(request.args.intent === 'implement', 'TASK_SCOPE', 'Expected implementation write', 403)
  if (task.mode === 'implement' && 'authorizationId' in args) {
    ensure(
      task.authorizationId === args.authorizationId &&
        (!task.batchId || ('batchId' in args && task.batchId === args.batchId)),
      'TASK_STALE',
      'Authorization changed',
      409,
    )
  }
  return task
}

// Advance only the inputs observed in the writer's own committed change set.
// A missing selection or completed batch leaves the old handoff stale.
export function advanceTask(model: Model, tx: Transaction, task: Task, request: Request) {
  guardTask(tx, model, task)
  if (['batch_complete', 'batch_fail'].includes(request.op)) {
    tx.set(key(task.taskId), null, 'tasks')
    return
  }
  const view = model.view(task.proposalId)
  const t = view.proposal ? plan(model, view.proposal) : undefined
  const diagrams = task.diagrams.map((item) => ({ ...item, revision: view.revision(item.path) }))
  if (
    diagrams.some(
      (item) =>
        !item.revision || item.nodeIds.some((n) => !anchors(view.entries.get(item.path)!.body).has(n)),
    )
  )
    return
  const context = build(model, {
    ...task,
    operationId: 'advance',
    confirmed: true,
    proposalRevision: t?.proposalRevision,
    stateRevision: t?.stateRevision,
    batchId: request.op === 'batch_start' ? view.proposal?.strict.batches.at(-1)?.id : task.batchId,
    diagrams: diagrams.map((d) => ({ ...d, revision: d.revision! })),
  })
  tx.set(key(task.taskId), json({ ...task, ...context }), 'tasks')
}

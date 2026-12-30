import { ensure, type Args, type Request } from '../contracts/index.ts'
import { asDiagram, governanceOf, saveProposal, type Model, type Proposal } from './model.ts'
import {
  bodyOnly,
  clean,
  expandTargets,
  formatDiagram,
  mintId,
  stepDigests,
  type Thread,
} from './diagrams.ts'
import { diagramPath, digest, inScope, sha, json } from './paths.ts'
import { plan, type Plan } from './plan.ts'
import { authorize, designer, record, verifyVersion } from './policy.ts'
import { contribute, readyBatch, type Actor } from './strict.ts'
import type { Transaction } from './storage.ts'

function checkRevision(expected: string | null, now: string | null, path: string) {
  ensure(expected === now, 'REVISION_CONFLICT', 'Diagram changed: ' + path, 409, {
    currentRevision: now,
    path,
  })
}
export function writeDiagram(model: Model, tx: Transaction, args: Args<'diagram_write'>, actor: Actor) {
  const { intent, proposalId, expectedRevision } = args
  const path = diagramPath(args.path)
  const body = bodyOnly(args.body)
  ensure(body, 'EMPTY', 'Diagram body required')
  const formal = model.view(),
    existing = model.formal.get(path)
  ensure(
    !model.errors[path] && !existing?.issues.length,
    'BAD_TRAILER',
    'Resolve file or annotation errors first',
    422,
  )
  if (intent === 'candidate') {
    ensure(proposalId && args.mode, 'MODE_REQUIRED', 'Choose proposalId and create or replace')
    const p = model.proposal(proposalId),
      target = model.view(p.id)
    verifyVersion(plan(model, p), args)
    ensure(!p.life.approval, 'APPROVED', 'Approved target is immutable', 409)
    ensure(
      inScope(path, p.meta.scope) && !p.meta.deletedDiagrams.includes(path),
      'SCOPE_VIOLATION',
      'Path not writable in candidate',
      403,
    )
    const prior = p.overrides.get(path)
    checkRevision(expectedRevision, prior ? target.revision(path) : null, path)
    if (!prior && existing) checkRevision(args.expectedSourceRevision ?? null, formal.revision(path), path)
    ensure(
      (args.mode === 'replace') === p.base.has(path),
      'MODE_MISMATCH',
      'Use replace for baseline files and create for new paths',
      409,
    )
    ensure(
      prior || p.base.has(path) === !!existing,
      'BASELINE_CHANGED',
      'Rebase before writing this path',
      409,
    )
    p.manifest.modes[path] = args.mode
    p.overrides.set(path, asDiagram(formatDiagram(body, [], prior?.raw ?? existing?.raw)))
    designer(p, actor)
    saveProposal(tx, p)
    return { path, proposalId }
  }
  checkRevision(expectedRevision, formal.revision(path), path)
  if (intent === 'implement') {
    ensure(proposalId, 'PROPOSAL_REQUIRED', 'Specify implementation proposal')
    const p = model.proposal(proposalId),
      t = plan(model, p)
    verifyVersion(t, args)
    const approval = authorize(model, p, t, args)
    ensure(
      approval.changed.includes(path) && ['replace', 'create'].includes(p.manifest.modes[path]),
      'SCOPE_VIOLATION',
      'Not an approved implementation target',
      403,
    )
    if (approval.governance === 'strict') contribute(checkBatch(t, p, args, path), actor)
    approval.progress[path] = sha(body)
    record(p, 'implement', actor, { path, bodyDigest: sha(body), batchId: args.batchId })
    saveProposal(tx, p)
  } else {
    ensure(
      !proposalId && !args.authorizationId && !args.mode,
      'INVALID_VIEW',
      'Formal edits cannot specify a proposal',
    )
    ensure(
      !model.active.some((p) => inScope(path, p.meta.scope) || p.life.approval!.reviewScope.includes(path)),
      'ACTIVE_SCOPE',
      'This path belongs to an active proposal',
      403,
    )
    ensure(
      intent === 'model' ? !existing : !!existing && !!args.basis,
      'BASIS_REQUIRED',
      'Model new diagrams or provide a source basis for correction',
    )
  }
  const output = formatDiagram(body, existing?.threads ?? [], existing?.raw)
  if (existing?.body !== body) tx.set(path, output, 'archRoot', existing?.raw ?? null)
  return { path, bodyDigest: asDiagram(output).bodyDigest }
}
function checkBatch(
  t: Plan,
  p: Proposal,
  args: { authorizationId?: string; batchId?: string },
  path: string,
) {
  const batch = readyBatch(p, args.authorizationId, args.batchId)
  ensure(
    p.meta.documentationOnly || t.impl.some((i) => i.origin.path === path && batch.implIds.includes(i.id)),
    'NOT_IN_BATCH',
    'No matching work item in current batch',
    409,
  )
  return batch
}
function relocate(
  p: Proposal,
  owner: string | null,
  path: string,
  reviewId: string,
  destOwner: string | null,
  dest: string,
  updated: Thread,
) {
  const work = p.life.approval?.workItems?.find((item) => {
    const where = item.movedTo ?? item.origin
    return where.ownerProposalId === owner && where.path === path && where.reviewId === reviewId
  })
  ensure(
    work && p.manifest.modes[work.origin.path] === 'delete',
    'APPROVED',
    'Only deletion work may move after approval',
    409,
  )
  work.movedTo = { ownerProposalId: destOwner, path: dest, reviewId: updated.id, targets: updated.targets }
}
// A file recreated outside the service may contain the right body but lack
// the unresolved discussions retained for the approved deletion.
function verifyRetained(saved: Thread[] | undefined, current: Thread[]) {
  if (!saved?.length) return
  const byId = new Map(current.map((r) => [r.id, r]))
  for (const prior of saved) {
    if (prior.status !== 'open' && !prior.testFailure) continue
    const item = byId.get(prior.id)
    ensure(
      item &&
        item.kind === prior.kind &&
        item.message === prior.message &&
        item.status === prior.status &&
        !!item.testFailure === !!prior.testFailure &&
        !!item.rerunPassed === !!prior.rerunPassed &&
        item.replies.length >= prior.replies.length,
      'OPEN_REVIEWS',
      'Restore the original discussion before editing or deleting: ' + prior.id,
      409,
    )
  }
}
export function checkDeletion(model: Model, path: string, threads: Thread[], moving: boolean) {
  ensure(
    !threads.some(
      (t) => (t.status === 'open' && !(moving && t.kind === 'impl')) || (t.testFailure && !t.rerunPassed),
    ),
    'OPEN_REVIEWS',
    'Transfer or close discussions before deletion',
    409,
  )
  const formal = model.view()
  for (const other of formal.paths)
    if (other !== path)
      ensure(
        !formal.get(other).links.some((l) => l.target === path),
        'STILL_REFERENCED',
        'Still linked by ' + other,
        409,
      )
}
export function deleteDiagram(model: Model, tx: Transaction, args: Args<'diagram_delete'>, actor: Actor) {
  const path = diagramPath(args.path)
  const p = model.proposal(args.proposalId),
    t = plan(model, p),
    formal = model.view()
  verifyVersion(t, args)
  const a = authorize(model, p, t, args)
  checkRevision(args.expectedRevision, formal.revision(path), path)
  ensure(
    p.manifest.modes[path] === 'delete' && a.changed.includes(path),
    'INVALID_DELETION',
    'Not on approved deletion list',
    403,
  )
  if (a.governance === 'strict') contribute(checkBatch(t, p, args, path), actor)
  const prior = model.formal.get(path)!
  const moving = a.governance === 'strict' && args.transferImpl
  ensure(!prior.issues.length, 'BAD_TRAILER', 'Repair malformed annotations first', 422)
  verifyRetained(a.deletionReviews?.[path], prior.threads)
  checkDeletion(model, path, prior.threads, !!moving)
  if (moving) {
    // The last formal diagram may have no other live destination.
    const list = (p.discussions.threads[path] ??= [])
    for (const item of prior.threads.filter((r) => r.status === 'open' && r.kind === 'impl')) {
      const id = list.some((r) => r.id === item.id) ? mintId(list.map((r) => r.id)) : item.id
      const moved = {
        ...item,
        id,
        targets: ['diagram'],
        stepDigests: undefined,
        originReviewId: item.id,
        originKey: JSON.stringify([null, path, item.id]),
      }
      relocate(p, null, path, item.id, p.id, path, moved)
      list.push(moved)
      record(p, 'review-transfer', actor, { path, dest: path, owner: p.id, from: item.id, to: id })
    }
  }
  record(p, 'implement', actor, { path, deleted: true, prior: prior.raw })
  a.progress[path] = null
  tx.set(path, null, 'archRoot', prior.raw)
  saveProposal(tx, p)
  return { path, deleted: true }
}

function updateFormal(model: Model, tx: Transaction, path: string, threads: Thread[]) {
  const doc = model.formal.get(path)!
  ensure(!doc.issues.length, 'BAD_TRAILER', 'Repair malformed annotations first', 422, doc.issues)
  tx.set(path, formatDiagram(doc.body, threads, doc.raw), 'archRoot', doc.raw)
}
export function closeImpl(model: Model, tx: Transaction, p: Proposal, t: Plan) {
  const changed = new Set<string>()
  for (const item of t.impl) {
    const list = item.ownerProposalId
      ? p.discussions.threads[item.path]
      : model.formal.get(item.path)!.threads
    list.find((x) => x.id === item.reviewId)!.status = 'resolved'
    if (!item.ownerProposalId) changed.add(item.path)
  }
  for (const path of changed) updateFormal(model, tx, path, model.formal.get(path)!.threads)
}

type ReviewRequest = Request<
  | 'review_add'
  | 'review_reply'
  | 'review_resolve'
  | 'review_reopen'
  | 'review_delete'
  | 'review_clear_resolved'
  | 'review_transfer'
>
export function review(model: Model, tx: Transaction, req: ReviewRequest, actor: Actor) {
  const { op, args } = req
  const path = diagramPath(args.path),
    view = model.view(args.proposalId),
    p = view.proposal
  if (p) verifyVersion(plan(model, p), args)
  const deleted = p?.manifest.modes[path] === 'delete'
  const doc = deleted
    ? (model.formal.get(path) ?? (p?.base.has(path) ? asDiagram(p.base.get(path)!) : undefined))
    : view.entries.get(path)
  ensure(doc, 'NOT_FOUND', 'No diagram at ' + path, 404)
  checkRevision(
    args.expectedRevision,
    deleted ? deletionRevision(model, p!, path) : view.revision(path),
    path,
  )
  if (p) ensure(inScope(path, p.meta.scope), 'SCOPE_VIOLATION', 'Review outside proposal', 403)
  let list = p ? (p.discussions.threads[path] ??= []) : doc.threads
  const active = p ?? model.active.find((a) => inScope(path, a.meta.scope))
  const saved = p ? undefined : active?.life.approval?.deletionReviews
  verifyRetained(saved?.[path], list)
  const strict = active && governanceOf(model, active) === 'strict'
  const guarded = (thread: Thread) => !!strict && thread.kind === 'impl'
  const who = actor.human ? 'human' : 'agent'
  let reviewId: string | undefined
  let kind = op === 'review_add' ? args.kind : undefined
  if (op === 'review_add') {
    const targets = expandTargets(args.targets)
    const stamps = stepDigests(doc.body, targets)
    const item: Thread = {
      id: mintId(list.map((r) => r.id)),
      kind: args.kind,
      author: args.author ?? who,
      targets,
      message: clean(args.message),
      replies: [],
      status: 'open',
      stepDigests: stamps,
    }
    ensure(!guarded(item) || !active?.life.approval, 'APPROVED', 'New strict work items require a draft', 409)
    if (args.testFailure) {
      ensure(args.kind === 'drift', 'INVALID_FAILURE', 'Failed tests are drift discussions')
      item.testFailure = true
    }
    if (args.origin) {
      const origin = args.origin
      const source = model
        .view(origin.ownerProposalId)
        .threads(diagramPath(origin.path))
        .find((r) => r.ownerProposalId === origin.ownerProposalId && r.id === origin.reviewId)
      ensure(
        source?.threadDigest === origin.threadDigest,
        'REVISION_CONFLICT',
        'Source discussion changed',
        409,
      )
      item.originReviewId = origin.reviewId
      item.originKey = JSON.stringify([origin.ownerProposalId, origin.path, origin.reviewId])
    }
    if (item.kind === 'impl' && p) designer(p, actor)
    list.push(item)
    reviewId = item.id
  } else if (op === 'review_clear_resolved') {
    list = list.filter((r) => r.status !== 'resolved' || guarded(r) || r.testFailure)
  } else {
    const item = list.find((t) => t.id === args.reviewId)
    ensure(item, 'NOT_FOUND', 'Review not held by this resource', 404)
    kind = item.kind
    const shown = view.threads(path).find((t) => t.ownerProposalId === (p?.id ?? null) && t.id === item.id)
    ensure(shown?.threadDigest === args.expectedThreadDigest, 'REVISION_CONFLICT', 'Thread changed', 409)
    reviewId = item.id
    if (op === 'review_reply') item.replies.push({ author: args.author ?? who, message: clean(args.message) })
    if (op === 'review_resolve') {
      ensure(
        !guarded(item),
        'INDEPENDENT_REVIEW_REQUIRED',
        'Close strict impl through implementation review',
        403,
      )
      if (item.testFailure) {
        ensure(
          args.rerunPassed && item.replies.length > (item.rerunAfter ?? 0),
          'TEST_FAILED',
          'Reply with the successful rerun and confirm it',
          409,
        )
        item.rerunPassed = true
      }
      item.status = 'resolved'
    }
    if (op === 'review_reopen') {
      item.status = 'open'
      if (item.testFailure) item.rerunAfter = item.replies.length
      delete item.rerunPassed
    }
    if (op === 'review_delete') {
      ensure(
        !guarded(item) && !item.testFailure,
        'PROTECTED_REVIEW',
        'Implementation and failure records must be retained',
        409,
      )
      list = list.filter((t) => t !== item)
      if (active) record(active, 'review-delete', actor, { path, thread: item, reason: args.reason })
    }
    if (op === 'review_transfer') {
      const dest = diagramPath(args.destination)
      ensure(
        (path !== dest || shown.unbound.length > 0 || digest(item.targets) !== digest(args.targets)) &&
          (!p || inScope(dest, p.meta.scope)),
        'INVALID_DESTINATION',
        'Invalid destination',
      )
      checkRevision(args.destinationRevision, view.revision(dest), dest)
      const destDoc = view.entries.get(dest)
      ensure(destDoc, 'NOT_FOUND', 'No destination diagram', 404)
      ensure(
        !active?.life.approval || inScope(dest, active.meta.scope),
        'SCOPE_VIOLATION',
        'Do not move approved work or open issues outside their scope',
        409,
      )
      const targets = expandTargets(args.targets)
      const updated = { ...item, targets, stepDigests: stepDigests(destDoc.body, targets) }
      if (path === dest) Object.assign(item, updated)
      else {
        const other = p ? (p.discussions.threads[dest] ??= []) : destDoc.threads
        verifyRetained(saved?.[dest], other)
        updated.originReviewId = item.id
        updated.originKey = JSON.stringify([p?.id ?? null, path, item.id])
        if (other.some((r) => r.id === item.id)) updated.id = mintId(other.map((r) => r.id))
        other.push(updated)
        reviewId = updated.id
        list = list.filter((t) => t !== item)
        if (!p) updateFormal(model, tx, dest, other)
        if (active) record(active, 'review-transfer', actor, { path, dest, from: item.id, to: updated.id })
      }
      if (active?.life.approval && guarded(item))
        relocate(active, p?.id ?? null, path, item.id, p?.id ?? null, dest, updated)
    }
  }
  if (p) p.discussions.threads[path] = list
  else {
    updateFormal(model, tx, path, list)
    if (saved && Object.hasOwn(saved, path)) saved[path] = list
    if (
      saved &&
      op === 'review_transfer' &&
      args.destination !== path &&
      Object.hasOwn(saved, args.destination)
    )
      saved[args.destination] = model.formal.get(args.destination)!.threads
  }
  if (active) saveProposal(tx, active)
  // A formal issue can affect the design review of several drafts. Retain
  // its changes even after resolution so an old report cannot become current.
  if (kind && kind !== 'impl' && op !== 'review_reply') {
    for (const candidate of p ? [p] : model.proposals.values()) {
      if (
        !candidate.strict.reports.length ||
        governanceOf(model, candidate) !== 'strict' ||
        (!inScope(path, candidate.meta.scope) &&
          !(op === 'review_transfer' && inScope(args.destination, candidate.meta.scope)))
      )
        continue
      const data = candidate.strict
      data.discussionRevision = digest([data.discussionRevision, args.operationId])
      tx.set(
        '.evolve/' + candidate.id + '/.evidence/records.json',
        json(data),
        'archRoot',
        candidate.raw.get('.evidence/records.json') ?? null,
      )
    }
  }
  return { path, reviewId, proposalId: p?.id ?? null }
}
export function deletionRevision(model: Model, p: Proposal, path: string) {
  return digest([
    p.id,
    path,
    model.view().revision(path),
    p.discussions.threads[path] ?? [],
    p.manifest.baseRevision,
  ])
}

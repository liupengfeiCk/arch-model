import { actions, ensure, proposalMeta, type Args } from '../contracts/index.ts'
import { baseHashes, checkMeta, preservedBase, saveProposal, type Model, type Proposal } from './model.ts'
import { digest, inScope, json, uid } from './paths.ts'
import { assess, evaluate, plan } from './plan.ts'
import {
  canConfirm,
  confirmed,
  confirmReview,
  guardInputs,
  inspectStrict,
  reviewOrigins,
  interruptBatch,
  type Actor,
} from './strict.ts'
import { gitBinding, gitConflicts, head } from './git.ts'
import type { Transaction } from './storage.ts'
import type { Checker } from './checks.ts'
import { verifyVersion, designer, fresh, record } from './policy.ts'
import { seal } from './recovery.ts'
import { closeImpl, checkDeletion } from './reviews.ts'
import { formatDiagram } from './diagrams.ts'

// An annotation-only entry still needs a visible diagram or deletion placeholder.
function keepReachable(model: Model, p: Proposal, actor: Actor, scope = p.meta.scope) {
  for (const [path, threads] of Object.entries(p.discussions.threads)) {
    if (inScope(path, scope) && (model.formal.has(path) || p.manifest.modes[path])) continue
    ensure(
      !threads.some((t) => t.status === 'open' || (t.testFailure && !t.rerunPassed)),
      'OPEN_REVIEWS',
      'Close or transfer discussions first: ' + path,
      409,
    )
    if (threads.length) record(p, 'retire-discussions', actor, { path, threads })
    delete p.discussions.threads[path]
  }
}

export function writeProposal(model: Model, tx: Transaction, args: Args<'proposal_write'>, actor: Actor) {
  const { proposalId } = args
  const prior = args.proposalRevision === null ? undefined : model.proposal(proposalId)
  const meta = proposalMeta.parse({ ...prior?.meta, ...args.meta })
  if (args.inherit && !args.meta.deletedDiagrams)
    meta.deletedDiagrams = meta.deletedDiagrams.filter((path) => !args.inherit?.includes(path))
  checkMeta(meta)
  ensure(meta.status === 'draft', 'INVALID_STATUS', 'Only a draft may be written')
  ensure(
    !(model.governance === 'strict' && meta.governance === 'standard'),
    'DOWNGRADE',
    'Project requires strict review',
    409,
  )
  const p = prior ?? fresh(model, proposalId, meta, actor)
  if (prior) {
    verifyVersion(plan(model, p), args)
    ensure(!p.life.approval, 'APPROVED', 'Approved target is immutable', 409)
    ensure(digest(p.meta.scope) === digest(meta.scope), 'SCOPE_CHANGED', 'Use rebase to update scope', 409)
    ensure(
      !(p.meta.governance === 'strict' && meta.governance !== 'strict'),
      'DOWNGRADE',
      'Cannot lower draft governance',
      409,
    )
  }
  for (const old of prior?.meta.edgeDecisions ?? []) {
    const item = meta.edgeDecisions.find((d) => d.id === old.id)
    ensure(
      item && (old.verdict === 'pending' || digest(item) === digest(old)),
      'DECISION_REQUIRED',
      'Only an explicit user decision can withdraw or revise an adjudicated item',
      403,
    )
  }
  for (const item of meta.edgeDecisions) {
    const old =
      args.proposalRevision !== null ? p.meta.edgeDecisions.find((d) => d.id === item.id) : undefined
    if (item.verdict !== 'pending' || item.reason)
      ensure(
        old && digest(old) === digest(item),
        'DECISION_REQUIRED',
        'Changed decisions must return to pending',
        403,
      )
  }
  ensure(
    new Set(meta.deletedDiagrams).size === meta.deletedDiagrams.length,
    'INVALID_DELETION',
    'Repeated deletion',
  )
  for (const path of args.inherit ?? []) {
    ensure(inScope(path, meta.scope) && p.manifest.modes[path], 'INVALID_OVERLAY', 'No override: ' + path)
    delete p.manifest.modes[path]
    p.overrides.delete(path)
  }
  for (const path of p.meta.deletedDiagrams)
    if (!meta.deletedDiagrams.includes(path)) delete p.manifest.modes[path]
  for (const path of meta.deletedDiagrams) {
    ensure(
      p.base.has(path) && !p.overrides.has(path),
      'INVALID_DELETION',
      'Expected a baseline without replacement: ' + path,
    )
    p.manifest.modes[path] = 'delete'
  }
  keepReachable(model, p, actor)
  p.meta = meta
  designer(p, actor)
  saveProposal(tx, p)
  return { proposalId }
}
export function rebase(model: Model, tx: Transaction, args: Args<'proposal_rebase'>, actor: Actor) {
  const p = model.proposal(args.proposalId),
    t = plan(model, p)
  verifyVersion(t, args)
  ensure(!p.life.approval, 'APPROVED', 'Revoke or replace approved proposal', 409)
  const scope = args.scope ?? p.meta.scope
  ensure(scope.length > 0, 'SCOPE_REQUIRED', 'Provide explicit diagram scope')
  checkMeta({ ...p.meta, scope })
  const prior = structuredClone(p.manifest)
  const base = preservedBase(model.formal, scope, model.view(p.id).entries)
  for (const [path, mode] of Object.entries(p.manifest.modes)) {
    ensure(inScope(path, scope), 'SCOPE_VIOLATION', 'Resolve out-of-scope override: ' + path)
    const choice = args.choices[path]
    if (p.base.get(path) !== base.get(path))
      ensure(choice, 'BASELINE_CHANGED', 'Choose inherit or keep: ' + path, 409)
    if (choice === 'inherit' || (mode === 'delete' && !base.has(path))) {
      delete p.manifest.modes[path]
      p.overrides.delete(path)
    } else if (mode !== 'delete') p.manifest.modes[path] = base.has(path) ? 'replace' : 'create'
  }
  tx.set(
    '.evolve/' + p.id + '/.history/' + uid() + '.json',
    json({ base: Object.fromEntries(p.base), manifest: prior, strict: p.strict }),
  )
  p.meta.deletedDiagrams = p.meta.deletedDiagrams.filter((path) => p.manifest.modes[path] === 'delete')
  keepReachable(model, p, actor, scope)
  p.meta.scope = scope
  p.base = base
  const hashes = baseHashes(base)
  p.manifest = {
    ...p.manifest,
    base: hashes,
    baseRevision: digest(hashes),
    scope,
    head: head(model.ws),
    branch: gitBinding(model.ws),
  }
  record(p, 'rebase', actor, { choices: args.choices })
  p.strict = { schemaVersion: 1, batches: [], tests: [], reports: [] }
  if (p.raw.has('.evidence/records.json')) tx.set('.evolve/' + p.id + '/.evidence/records.json', null)
  saveProposal(tx, p)
  return { proposalId: p.id, baseRevision: p.manifest.baseRevision }
}
function canRestore(p: Proposal, t: ReturnType<typeof plan>, path: string) {
  const a = p.life.approval
  return (
    p.manifest.modes[path] === 'delete' &&
    t.progress[path] === null &&
    a?.progress[path] !== null &&
    !!a?.deletionReviews?.[path] &&
    t.entries.some((e) => e.path === path && e.base === a.progress[path])
  )
}
export async function reviewState(model: Model, p: Proposal, checker: Checker) {
  const t = plan(model, p)
  const strict = t.governance === 'strict' ? inspectStrict(model, p, t) : undefined
  const state = await assess(model, p, checker, strict)
  if (strict) {
    const after = inspectStrict(model, p, t)
    ensure(
      after.input.sourceSnapshotId === strict.input.sourceSnapshotId &&
        after.input.complete === strict.input.complete &&
        digest(after.strictAcceptance) === digest(strict.strictAcceptance),
      'STALE_EVIDENCE',
      'Review inputs changed during validation',
      409,
    )
  }
  if (strict?.needsFreshDesign) state.facts.execution.push('design-evidence-changed')
  if (strict?.unrecorded) state.facts.execution.push('unrecorded-source-change')
  const eligibility = actions.map((action) => [action, evaluate(action, state.facts, t.governance)] as const)
  const decision = evaluate(p.life.approval ? 'archive' : 'approve', state.facts, t.governance)
  const approval = p.life.approval
  const entries = t.entries.map((entry) => {
    const path = entry.path
    const restore = entry.conflict && canRestore(p, t, path)
    const accept =
      !!approval?.authorized &&
      !approval.paused &&
      !strict &&
      state.facts.execution.every((reason) => reason === 'baseline-changed') &&
      !model.errors[path] &&
      entry.conflict &&
      approval.changed.includes(path) &&
      (entry.mode === 'delete'
        ? restore &&
          !approval.deletionReviews![path].some(
            (r) => r.status === 'open' || (r.testFailure && !r.rerunPassed),
          )
        : entry.current !== null)
    return { ...entry, restore, accept }
  })
  const reports = strict
    ? p.strict.reports.map((r) => ({
        ...r,
        ...reviewOrigins(p, r),
        confirmed: confirmed(r),
        confirmable: canConfirm(p, strict, decision.phase, r),
      }))
    : []
  const available = eligibility
    .filter(([action, result]) => {
      if (!result.allowed) return false
      if (action === 'accept-change') return entries.some((e) => e.accept)
      if (action === 'restore-missing') return entries.some((e) => e.restore)
      if (action === 'confirm-review') return reports.some((r) => r.confirmable)
      if (action === 'return') return decision.phase === 'Reviewing'
      return true
    })
    .map(([action]) => action)
  const status = {
    ...t,
    entries,
    meta: p.meta,
    authorizationId: approval?.authorized ?? null,
    generation: approval?.generation,
    phase: decision.phase,
    blockers: decision.blockers,
    available: model.blocked ? [] : available,
    targetCheck: state.targetCheck,
    formalCheck: state.formalCheck,
    checksPassed: state.checksPassed,
    emptyDeletion: state.empty,
    governanceSource: {
      project: model.governance,
      proposal: p.meta.governance,
      frozen: approval?.governance,
    },
    strict: strict
      ? {
          ...strict,
          records: {
            ...p.strict,
            reports,
            tests: p.strict.tests.map((r) => ({
              ...r,
              current: strict.runs.includes(r),
              currentLogIssue: strict.logIssues[r.runId],
            })),
          },
        }
      : undefined,
  }
  return { ...state, strict, status }
}
export async function action(
  model: Model,
  tx: Transaction,
  args: Args<'proposal_action'>,
  actor: Actor,
  checker: Checker,
) {
  const p = model.proposal(args.proposalId)
  const { facts, t, status, strict } = await reviewState(model, p, checker)
  verifyVersion(t, args)
  ensure(args.previewDigest === t.previewDigest, 'STALE_PREVIEW', 'Preview expired', 409)
  ensure(
    !args.governance || args.governance === t.governance,
    'GOVERNANCE_CHANGED',
    'Save strict draft and complete design review before approval',
    409,
  )
  const a = p.life.approval
  const check = evaluate(args.action, facts, t.governance)
  ensure(check.allowed, 'BLOCKED', 'Action blocked: ' + check.blockers.join(', '), 409, check.blockers)
  if (
    strict &&
    ['approve', 'authorize', 'replace', 'archive', 'resume', 'confirm-review'].includes(args.action)
  )
    guardInputs(tx, model, p, strict.input, strict.runs)
  if (['approve', 'authorize', 'replace', 'archive', 'resume', 'accept-change'].includes(args.action)) {
    const branch = p.manifest.branch
    tx.guard(() =>
      ensure(
        branch === gitBinding(model.ws) && !gitConflicts(model.ws, t.reviewScope, p.id).length,
        'STALE_PREVIEW',
        'Git state changed',
        409,
      ),
    )
  }
  record(p, args.action, actor, { reason: args.reason, preview: t.previewDigest })
  switch (args.action) {
    case 'replace':
    case 'approve': {
      if (args.action === 'replace') {
        const old = model.active[0]
        ensure(
          old && args.prior?.proposalId === old.id,
          'PRIOR_REQUIRED',
          'Supply current active target and versions',
          409,
        )
        verifyVersion(plan(model, old), args.prior)
        seal(model, tx, old, 'Superseded', { replacement: p.id })
      }
      p.meta.status = 'approved'
      p.life.approval = {
        rootInstance: model.ws.rootInstance,
        governance: t.governance,
        targetDigest: t.targetDigest,
        frozen: t.frozen,
        authorized: t.governance === 'standard' && !args.lockOnly ? uid() : null,
        generation: 1,
        paused: false,
        approvedAt: new Date().toISOString(),
        progress: t.progress,
        changed: t.changed,
        deletionReviews: p.meta.deletedDiagrams.length
          ? Object.fromEntries(p.meta.deletedDiagrams.map((path) => [path, model.formal.get(path)!.threads]))
          : undefined,
        workItems: strict ? t.impl.map(({ id, origin }) => ({ id, origin })) : undefined,
        reviewScope: t.reviewScope,
        baseRevision: t.baseRevision,
        branch: gitBinding(model.ws),
      }
      break
    }
    case 'authorize':
    case 'resume':
      a!.authorized = uid()
      a!.generation++
      a!.paused = false
      break
    case 'revoke':
      p.meta.status = 'draft'
      delete p.life.approval
      break
    case 'return':
    case 'pause':
      if (strict) interruptBatch(p, strict.input, args.reason || 'Paused by user')
      a!.paused = true
      a!.authorized = null
      break
    case 'restore-missing': {
      const path = args.path
      ensure(
        path && canRestore(p, t, path),
        'INVALID_DELETION',
        'Only a missing approved deletion with a known baseline can be restored',
        409,
      )
      tx.set(path, formatDiagram(p.base.get(path)!, a!.deletionReviews![path]), 'archRoot', null)
      break
    }
    case 'accept-change':
      ensure(
        args.path && args.reason && t.conflicts.includes(args.path) && a!.changed.includes(args.path),
        'INVALID_CHANGE',
        'Select an authorized path and explain the edit',
      )
      ensure(
        a!.authorized &&
          !a!.paused &&
          a!.governance === 'standard' &&
          !model.errors[args.path] &&
          facts.execution.every((reason) => reason === 'baseline-changed'),
        'BLOCKED',
        'Only authorized standard edits may be reconciled',
        409,
      )
      if (t.progress[args.path] === null) {
        const path = args.path
        ensure(canRestore(p, t, path), 'INVALID_DELETION', 'Restore the unverified deletion first', 409)
        const reviews = a!.deletionReviews![path]
        checkDeletion(model, path, reviews, false)
        record(p, 'implement', actor, {
          path,
          accepted: true,
          deleted: true,
          prior: formatDiagram(p.base.get(path)!, reviews),
        })
      } else {
        ensure(
          p.manifest.modes[args.path] !== 'delete',
          'INVALID_DELETION',
          'Restore the approved baseline before deleting',
          409,
        )
        record(p, 'implement', actor, { path: args.path, accepted: true })
      }
      a!.progress[args.path] = t.progress[args.path]
      break
    case 'discard':
      return seal(model, tx, p, 'Discarded', { reason: args.reason })
    case 'abort':
      return seal(model, tx, p, 'Aborted', { reason: args.reason, remaining: t.remaining, issues: t.threads })
    case 'archive':
      return seal(model, tx, p, 'Archived', { ...status, authorizationId: undefined })
    case 'confirm-review':
      ensure(strict, 'STRICT_ONLY', 'No strict report to confirm')
      if (confirmReview(p, strict, status.phase, args.reportId)) closeImpl(model, tx, p, t)
      break
  }
  saveProposal(tx, p)
  return { proposalId: p.id, action: args.action, authorizationId: p.life.approval?.authorized ?? null }
}

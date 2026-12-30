import { closure, governanceOf, type Model, type Proposal, type View, type Approval } from './model.ts'
import { digest, inScope, sha } from './paths.ts'
import { gitBinding, gitConflicts } from './git.ts'
import { type Governance, type Action } from '../contracts/index.ts'
import type { Checker, CheckReport } from './checks.ts'

// Short ids are local to their owner. The approved assignment remains
// stable when a user transfers the conversation off a deleted diagram.
function workItems(threads: ReturnType<View['threads']>, approval?: Approval) {
  const bindings = approval?.workItems
  const items = threads.filter((r) => r.kind === 'impl')
  const key = (owner: string | null, path: string, id: string) => JSON.stringify([owner, path, id])
  const locations = new Map(
    bindings?.map((item, index) => {
      const where = item.movedTo ?? item.origin
      return [key(where.ownerProposalId, where.path, where.reviewId), { item, index }] as const
    }),
  )
  const counts = new Map<string, number>()
  for (const t of items) if (t.status === 'open') counts.set(t.id, (counts.get(t.id) ?? 0) + 1)
  return items
    .flatMap((t) => {
      const address = key(t.ownerProposalId, t.path, t.id)
      const found = locations.get(address)
      if (!found && t.status !== 'open' && (!approval || bindings)) return []
      const current = { path: t.path, ownerProposalId: t.ownerProposalId, reviewId: t.id, targets: t.targets }
      const origin = found?.item.origin ?? current
      const expected = found?.item.movedTo ?? origin
      const id =
        found?.item.id ?? ((counts.get(t.id) ?? 0) > 1 ? t.id + '-' + digest(address).slice(0, 12) : t.id)
      return [
        {
          ...t,
          id,
          reviewId: t.id,
          origin,
          order: found?.index ?? items.length,
          validLocation: digest(current) === digest(expected),
        },
      ]
    })
    .sort((a, b) => a.order - b.order)
}

export function plan(model: Model, p: Proposal) {
  const target = model.view(p.id),
    formal = model.view()
  const approval = p.life.approval
  const scope = p.meta.scope
  const keys = [
    ...new Set([
      ...target.paths,
      ...formal.paths,
      ...p.base.keys(),
      ...Object.keys(model.errors),
      ...Object.keys(p.discussions.threads),
      ...Object.keys(p.manifest.modes),
    ]),
  ]
  const owned = keys.filter((key) => inScope(key, scope))
  const reviewScope = closure(
    [target.entries, formal.entries],
    [...owned, ...p.base.keys(), ...(approval?.reviewScope ?? [])],
  )
  const entries = reviewScope.map((path) => {
    const base = p.base.has(path) ? sha(p.base.get(path)!) : null
    const current = formal.entries.has(path) ? formal.entries.get(path)!.bodyDigest : null
    const desired = target.entries.has(path) ? target.entries.get(path)!.bodyDigest : null
    const mode = Object.hasOwn(p.manifest.modes, path) ? p.manifest.modes[path] : 'inherit'
    const category = !inScope(path, scope)
      ? 'dependency'
      : mode === 'replace'
        ? 'modified'
        : mode === 'delete'
          ? 'deleted'
          : mode === 'create'
            ? 'added'
            : 'inherited'
    const conflict = approval ? approval.progress[path] !== current : mode !== 'inherit' && current !== base
    return { path, mode, category, base, current, desired, conflict, remaining: current !== desired }
  })
  const selected = entries.filter((e) => e.mode !== 'inherit')
  const changed = selected.map((e) => e.path)
  const remaining = selected.filter((e) => e.remaining).map((e) => e.path)
  const conflicts = entries.filter((e) => e.conflict).map((e) => e.path)
  const threads = reviewScope
    .flatMap((path) => target.threads(path))
    .filter((t) => inScope(t.path, scope) || t.ownerProposalId === p.id)
  const impl = workItems(threads, approval)
  const governance = governanceOf(model, p)
  const frozen = Object.fromEntries(entries.map((e) => [e.path, e.desired]))
  const progress = Object.fromEntries(entries.map((e) => [e.path, e.current]))
  const stateRevision = digest([p.life, p.strict])
  const proposalRevision = digest([
    model.ws.archRootId,
    p.id,
    Object.fromEntries(p.raw),
    governance,
    reviewScope.map((path) => [path, formal.revision(path)]),
  ])
  const targetDigest = digest({
    id: p.id,
    meta: { ...p.meta, status: undefined },
    modes: p.manifest.modes,
    frozen,
    impl:
      governance === 'strict'
        ? impl.map((t) => [
            t.id,
            t.origin.path,
            t.origin.ownerProposalId,
            t.message,
            t.validLocation ? t.origin.targets : null,
          ])
        : [],
  })
  const baseRevision = p.manifest.baseRevision
  const formalDigest = digest(progress)
  const previewDigest = digest([proposalRevision, stateRevision, governance, targetDigest])
  const designKey = digest([targetDigest, baseRevision, reviewScope])
  return {
    id: p.id,
    governance,
    entries,
    reviewScope,
    changed,
    remaining,
    conflicts,
    threads,
    impl,
    progress,
    frozen,
    proposalRevision,
    stateRevision,
    targetDigest,
    baseRevision,
    formalDigest,
    previewDigest,
    designKey,
  }
}
export type Plan = ReturnType<typeof plan>
export interface Facts {
  approved: boolean
  authorized: boolean
  paused: boolean
  started: boolean
  activeOther: boolean
  design: string[]
  execution: string[]
  acceptance: string[]
  strictDesign: string[]
  strictAcceptance: string[]
  strictFinal: string[]
}
const uniq = (items: string[]) => [...new Set(items)]
export function evaluate(action: Action | 'implement', f: Facts, governance: Governance) {
  const strict = governance === 'strict'
  const design = uniq([...f.design, ...(strict ? f.strictDesign : [])])
  const acceptance = uniq([...f.execution, ...f.acceptance, ...(strict ? f.strictAcceptance : [])])
  if (!f.authorized) acceptance.push('authorization-required')
  if (f.paused) acceptance.push('execution-paused')
  const phase = !f.approved
    ? 'Draft'
    : f.paused
      ? 'Paused'
      : !f.authorized
        ? 'Approved'
        : acceptance.length
          ? 'Converging'
          : 'Reviewing'
  const blocked: string[] = []
  if (action === 'approve' || action === 'replace' || action === 'discard') {
    if (f.approved) blocked.push('draft-required')
    if (action !== 'discard') blocked.push(...design)
    if (action === 'approve' && f.activeOther) blocked.push('active-proposal')
    if (action === 'replace' && !f.activeOther) blocked.push('no-active-proposal')
  } else if (action !== 'confirm-review') {
    if (!f.approved) blocked.push('approval-required')
    if (action === 'revoke' && f.started) blocked.push('implementation-started')
    if (action === 'authorize' || action === 'resume') {
      blocked.push(...f.execution)
      if (f.authorized) blocked.push('already-authorized')
      if ((action === 'resume') !== f.paused) blocked.push('wrong-resume-state')
    }
    if (action === 'return' && phase !== 'Reviewing') blocked.push('not-ready')
    if (action === 'implement' || action === 'pause' || action === 'return') {
      if (action === 'implement') blocked.push(...f.execution)
      if (!f.authorized || f.paused) blocked.push('authorization-required')
    }
    if (action === 'archive') blocked.push(...acceptance, ...(strict ? f.strictFinal : []))
  }
  return { phase, allowed: blocked.length === 0, blockers: uniq(blocked) }
}

export async function assess(
  model: Model,
  p: Proposal,
  checker: Checker,
  strictFacts?: Pick<Facts, 'strictDesign' | 'strictAcceptance' | 'strictFinal'>,
) {
  const a = p.life.approval,
    t = plan(model, p)
  const design: string[] = [],
    execution: string[] = [],
    acceptance: string[] = []
  const target = model.view(p.id),
    formal = model.view()
  const paths = t.reviewScope.filter((path) => target.paths.has(path) || path in model.errors)
  const current = t.reviewScope.filter((path) => formal.paths.has(path) || path in model.errors)
  const targetCheck = await checker.check(target, paths, true)
  let formalCheck: CheckReport | undefined
  const removesAll = p.meta.deletedDiagrams.length > 0 && !paths.some((path) => inScope(path, p.meta.scope))
  const empty = !!p.meta.emptyTarget && removesAll
  if (removesAll && !empty) design.push('empty-target-required')
  if (t.entries.some((e) => e.mode !== 'inherit' && e.desired === e.base && e.current === e.base))
    design.push('identical-target')
  if (p.meta.emptyTarget && !empty) design.push('invalid-empty-target')
  if (!t.changed.length) design.push('no-changes')
  // An intentional deletion has its own baseline/absence check. The empty
  // renderer report itself stays empty and never counts as a rendered diagram.
  const targetValid =
    targetCheck.passed ||
    (empty && targetCheck.status === 'empty' && targetCheck.complete && !targetCheck.failures.length)
  if (!targetValid) design.push('candidate-check-failed')
  if (empty && !a) {
    formalCheck = await checker.check(formal, current, true)
    if (!formalCheck.passed) design.push('deletion-base-invalid')
  }
  if (a && (digest(a.frozen) !== digest(t.frozen) || digest(a.changed) !== digest(t.changed)))
    execution.push('manifest-changed')
  if (t.conflicts.length) (a ? execution : design).push('baseline-changed')
  if (t.entries.some((e) => e.mode === 'inherit' && e.base !== e.current) && !a)
    design.push('rebase-required')
  if (p.meta.edgeDecisions.some((d) => ['discuss', 'pending'].includes(d.verdict)))
    design.push('decision-required')
  if (t.threads.some((t) => t.status === 'open' && t.kind !== 'impl' && t.kind !== 'proposal'))
    design.push('design-discussion')
  if (model.blocked) {
    design.push('recovery-required')
    execution.push('recovery-required')
  }
  if (a && (a.targetDigest !== t.targetDigest || a.baseRevision !== t.baseRevision))
    execution.push('target-changed')
  try {
    if (gitConflicts(model.ws, t.reviewScope, p.id).length) (a ? execution : design).push('git-conflict')
    if (gitBinding(model.ws) !== (a ? a.branch : p.manifest.branch))
      (a ? execution : design).push('branch-changed')
  } catch {
    ;(a ? execution : design).push('git-unavailable')
  }
  if (t.remaining.length) acceptance.push('differences-remain')
  if (a && !t.remaining.length) {
    formalCheck = await checker.check(formal, current, true)
  }
  const formalValid =
    !formalCheck || formalCheck.passed || (!!a && empty && !current.length && formalCheck.complete)
  if (a && !formalValid) acceptance.push('formal-check-failed')
  if (!targetValid) acceptance.push('candidate-check-failed')
  const checksPassed =
    targetValid &&
    formalValid &&
    removesAll === !!p.meta.emptyTarget &&
    (!empty || t.entries.filter((e) => e.mode === 'delete').every((e) => e.base !== null && !e.conflict))
  if (t.threads.some((r) => r.status === 'open' && (t.governance !== 'strict' || r.kind !== 'impl')))
    acceptance.push('open-reviews')
  if (t.threads.some((r) => r.testFailure && !r.rerunPassed)) acceptance.push('failed-test')
  const facts: Facts = {
    approved: !!a,
    authorized: !!a?.authorized,
    paused: !!a?.paused,
    started: !!a && (p.strict.batches.length > 0 || p.life.history.some((h) => h.type === 'implement')),
    activeOther: model.active.some((item) => item.id !== p.id),
    design,
    execution,
    acceptance,
    strictDesign: [],
    strictAcceptance: [],
    strictFinal: [],
    ...strictFacts,
  }
  return { t, facts, targetCheck, formalCheck, empty, checksPassed }
}

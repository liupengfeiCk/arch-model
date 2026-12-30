import { z } from 'zod'
import { schemas, id, type Stage, type Request, ensure, Problem } from '../contracts/index.ts'
import { digest, inScope, readBytes, safeJoin, sha, sourcePath, uid, type Workspace } from './paths.ts'
import { inputChanges, snapshot, type Snapshot } from './git.ts'
import type { Model, Proposal } from './model.ts'
import type { Plan } from './plan.ts'
import type { Transaction } from './storage.ts'

export const identitySchema = z.object({
  host: z.string().optional(),
  hostSessionId: z.string().optional(),
  mcpInstanceId: z.string().optional(),
  sessionTag: z.string().optional(),
})
export type Identity = z.infer<typeof identitySchema>
export interface Actor extends Identity {
  channel: 'browser' | 'cli' | 'mcp' | 'embedded'
  human: boolean
}
export function identity(actor: Actor): Identity {
  const { host, hostSessionId, mcpInstanceId, sessionTag } = actor
  return { host, hostSessionId, mcpInstanceId, sessionTag }
}
export function independence(reviewer: Identity, others: Identity[]) {
  if (!reviewer.host || !reviewer.hostSessionId || !others.length) return 'unknown'
  if (others.some((p) => p.host === reviewer.host && p.hostSessionId === reviewer.hostSessionId))
    return 'same'
  if (others.every((p) => p.host === reviewer.host && p.hostSessionId)) return 'different'
  return 'unknown'
}
const snapshotSchema = z.object({
  sourceSnapshotId: z.string(),
  head: z.string().nullable(),
  entries: z.record(z.string(), z.string().nullable()),
  complete: z.boolean(),
  issues: z.array(z.string()),
})
const batchSchema = schemas.batch_start
  .omit({ taskId: true, operationId: true, proposalRevision: true, stateRevision: true, proposalId: true })
  .extend({
    id,
    state: z.enum(['active', 'complete', 'failed']),
    identity: identitySchema,
    participants: z.array(identitySchema).optional(),
    start: snapshotSchema,
    finish: snapshotSchema.optional(),
    changedFiles: z.array(z.string()).optional(),
    summary: z.string().optional(),
  })
  .passthrough()
const runSchema = schemas.test_record
  .omit({ taskId: true, operationId: true, stateRevision: true, proposalRevision: true })
  .extend({
    runId: id,
    verified: z.boolean(),
    unverifiedReason: z.string().optional(),
    afterSnapshotId: z.string(),
    identity: identitySchema,
  })
  .passthrough()
const reportSchema = schemas.evidence_submit
  .omit({ taskId: true, operationId: true, stateRevision: true, proposalRevision: true })
  .extend({
    id,
    identity: identitySchema,
    independence: z.enum(['same', 'different', 'unknown']),
    confirmed: z.boolean().optional(),
    confirmationDigest: z.string().optional(),
    input: z.string(),
    baseRevision: z.string(),
    formalDigest: z.string(),
    reviewedAt: z.string(),
    scopeManifestId: z.string(),
  })
  .passthrough()
export const strictSchema = z
  .object({
    schemaVersion: z.literal(1),
    batches: z.array(batchSchema),
    tests: z.array(runSchema),
    reports: z.array(reportSchema),
    initial: snapshotSchema.optional(),
    discussionRevision: z.string().optional(),
  })
  .passthrough()
export type StrictData = z.infer<typeof strictSchema>
type Batch = z.infer<typeof batchSchema>
type Report = z.infer<typeof reportSchema>
type TestRecord = z.infer<typeof runSchema>
const includesAll = (all: string[], required: string[]) => required.every((id) => all.includes(id))
function logIssue(ws: Workspace, log: string, logDigest: string) {
  if (!/^[0-9a-f]{64}$/i.test(logDigest)) return 'invalid-log-digest'
  try {
    const value = readBytes(safeJoin(ws.projectRoot, sourcePath(log)), 8 * 1024 * 1024)
    if (value === null) return 'log-missing'
    if (sha(value) !== logDigest.toLowerCase()) return 'log-digest-mismatch'
  } catch (e) {
    if (e instanceof Problem) return e.code === 'INVALID_FILE' ? 'invalid-log-file' : 'unsafe-log-path'
    return 'log-unreadable'
  }
}
export function contribute(batch: Batch, actor: Actor) {
  // Old batches cannot prove who wrote the implementation.
  const people = (batch.participants ??= [{}])
  const who = identity(actor)
  if (!people.some((person) => digest(person) === digest(who))) people.push(who)
}
function participants(p: Proposal, stage: Stage) {
  if (stage === 'design') return p.life.designers
  const people = p.strict.batches.flatMap((b) => [b.identity, ...(b.participants ?? [{}])])
  // Legacy records only retained the runner in the test record.
  const unique = new Map(
    [...people, ...p.strict.tests.map((r) => r.identity)].map((who) => [digest(who), who]),
  )
  return [...unique.values()]
}
// Only the host identity pair enters independence(). The remaining fields
// help a human compare the report with the current participants.
export function reviewOrigins(p: Proposal, report: Report) {
  const people = participants(p, report.stage)
  const { mcpInstanceId, sessionTag } = report.identity
  const identityHints: string[] = []
  if (mcpInstanceId && people.some((person) => person.mcpInstanceId === mcpInstanceId))
    identityHints.push('shared-mcp-instance')
  if (sessionTag && people.some((person) => person.sessionTag === sessionTag))
    identityHints.push('shared-session-tag')
  return { participants: people, identityHints }
}
function key(p: Proposal, t: Plan, input: Snapshot, stage: Stage) {
  return digest([
    stage,
    t.designKey,
    input.sourceSnapshotId,
    t.formalDigest,
    participants(p, stage),
    stage === 'implementation' ? [p.strict.batches, p.strict.tests, p.life.approval?.generation] : [],
    p.strict.discussionRevision,
    t.threads.filter((r) => r.kind !== 'impl' && r.status === 'open').map((r) => r.threadDigest),
  ])
}
function fingerprint(report: Report) {
  const { confirmed, confirmationDigest, ...result } = report
  return digest(result)
}
export function confirmed(report: Report) {
  return report.confirmed === true && report.confirmationDigest === fingerprint(report)
}
function successful(p: Proposal, report?: Report) {
  if (!report || report.verdict !== 'passed') return false
  const actual = independence(report.identity, participants(p, report.stage))
  return (
    actual === report.independence && (actual === 'different' || (actual === 'unknown' && confirmed(report)))
  )
}
// Preserve the whole failed scene, but carry only planned changes into a retry.
function boundary(batch: Batch | undefined, initial?: Snapshot) {
  if (!batch) return initial?.entries ?? {}
  const { start, finish } = batch
  if (!finish) return start.entries
  // Even an incomplete snapshot can contain independently read, permitted
  // edits. Missing unplanned inputs still have to match their original bytes.
  const entries = { ...start.entries }
  for (const path of batch.files) {
    const value = finish.entries[path]
    if (typeof value === 'string' || (value === null && batch.deletedFiles.includes(path)))
      entries[path] = value
  }
  return entries
}
export function inspectStrict(model: Model, p: Proposal, t: Plan) {
  const { batches, tests, reports, initial } = p.strict
  const scope = p.meta.sourceScope
  const lastBatch = batches.at(-1)
  const expected = boundary(lastBatch, initial)
  const previous = Object.keys(expected)
  const plannedDeletes = previous.filter(
    (name) =>
      expected[name] === null || (lastBatch?.state === 'active' && lastBatch.deletedFiles.includes(name)),
  )
  const input = snapshot(model.ws, scope, previous, plannedDeletes)
  const unrecorded =
    !!lastBatch &&
    lastBatch.state !== 'active' &&
    (!input.complete || digest(expected) !== digest(input.entries))
  const issues: string[] = [],
    strictDesign: string[] = [],
    strictAcceptance: string[] = [],
    strictFinal: string[] = []
  const ids = t.impl.map((r) => r.id)
  if (!input.complete) issues.push('unverified-source')
  if (new Set(ids).size !== ids.length) issues.push('ambiguous-impl-id')
  if (!p.meta.documentationOnly) {
    if (!ids.length || t.changed.some((path) => !t.impl.some((item) => item.origin.path === path)))
      issues.push('impl-required')
    if (!scope.write.length || !Object.keys(input.entries).length) issues.push('source-scope-required')
    if (
      !p.meta.tests.length ||
      !includesAll(
        p.meta.tests.flatMap((test) => test.implIds),
        ids,
      ) ||
      p.meta.tests.some((test) => !test.implIds.length || !includesAll(ids, test.implIds))
    )
      issues.push('test-plan-required')
  } else if (scope.write.length) issues.push('documentation-cannot-write-code')
  strictDesign.push(...issues)
  strictAcceptance.push(...issues)
  const designKey = key(p, t, input, 'design'),
    finalKey = key(p, t, input, 'implementation')
  const latest = (stage: Stage) => reports.findLast((r) => r.stage === stage)
  const first = latest('design'),
    last = latest('implementation')
  const designed = first?.input === designKey && successful(p, first)
  if (!designed) strictDesign.push('design-review-required')
  const completed = batches.filter((b) => b.state === 'complete')
  if (!batches.length || batches.some((b) => b.state === 'active')) strictAcceptance.push('batch-incomplete')
  // A successful retry discharges its entire earlier failure chain.
  const covered = new Set<string>()
  for (const b of batches.slice().reverse()) {
    if ((b.state === 'complete' || covered.has(b.id)) && b.retryOf) covered.add(b.retryOf)
  }
  if (batches.some((b) => b.state === 'failed' && !covered.has(b.id))) strictAcceptance.push('batch-failed')
  if (
    !includesAll(
      completed.flatMap((b) => b.implIds),
      ids,
    )
  )
    strictAcceptance.push('incomplete-impl')
  if (unrecorded) strictAcceptance.push('unrecorded-source-change')
  const runs: TestRecord[] = []
  const logIssues: Record<string, string> = Object.create(null)
  for (const test of p.meta.tests) {
    const run = tests.findLast((r) => r.testId === test.id)
    if (run?.verified && run.sourceSnapshotId === input.sourceSnapshotId) {
      const issue = logIssue(model.ws, run.log, run.logDigest)
      if (issue) logIssues[run.runId] = issue
    }
    if (
      !run ||
      !completed.some((b) => b.id === run.batchId) ||
      !run.verified ||
      run.sourceSnapshotId !== input.sourceSnapshotId ||
      logIssues[run.runId]
    )
      strictAcceptance.push('test-required:' + test.id)
    else runs.push(run)
  }
  if (last?.input !== finalKey || !successful(p, last)) strictFinal.push('implementation-review-required')
  if (t.impl.some((r) => r.status !== 'resolved')) strictFinal.push('open-impl')
  const approval = p.life.approval
  const needsFreshDesign =
    !!approval &&
    (!initial ||
      !successful(p, first) ||
      (!batches.length && (!designed || initial.sourceSnapshotId !== input.sourceSnapshotId)))
  return {
    input,
    ids,
    designKey,
    finalKey,
    runs,
    logIssues,
    completed,
    needsFreshDesign,
    unrecorded,
    strictDesign,
    strictAcceptance,
    strictFinal,
  }
}

// Rendering is asynchronous. Recheck source bytes and log files inside the write
// queue after rendering and immediately before the journal becomes durable.
export function guardInputs(tx: Transaction, model: Model, p: Proposal, input: Snapshot, runs: TestRecord[]) {
  const paths = Object.keys(input.entries)
  const missing = paths.filter((path) => input.entries[path] === null)
  tx.guard(() => {
    const current = snapshot(model.ws, p.meta.sourceScope, paths, missing)
    ensure(
      current.complete &&
        current.sourceSnapshotId === input.sourceSnapshotId &&
        runs.every((run) => !logIssue(model.ws, run.log, run.logDigest)),
      'STALE_EVIDENCE',
      'Source or test evidence changed before commit',
      409,
    )
  })
}

export function interruptBatch(p: Proposal, input: Snapshot, reason: string) {
  const batch = p.strict.batches.find((b) => b.state === 'active')
  if (!batch) return
  batch.state = 'failed'
  batch.summary = reason
  batch.finish = input
  batch.changedFiles = inputChanges(batch.start, input)
}

export function readyBatch(p: Proposal, authorizationId: string | undefined, batchId: string | undefined) {
  const batch = p.strict.batches.find((b) => b.id === batchId)
  ensure(
    batch && batch.state === 'active' && batch.authorizationId === authorizationId,
    'BATCH_REQUIRED',
    'Active batch required',
    409,
  )
  return batch
}
export function strictWrite(
  model: Model,
  p: Proposal,
  t: Plan,
  request: Request<'batch_start' | 'batch_fail' | 'batch_complete' | 'test_record' | 'evidence_submit'>,
  actor: Actor,
  tx: Transaction,
) {
  const { op, args } = request,
    ws = model.ws,
    who = identity(actor),
    store = p.strict
  const s = inspectStrict(model, p, t),
    approval = p.life.approval
  ensure(t.governance === 'strict', 'STRICT_ONLY', 'This command is only for strict proposals', 409)
  if (op !== 'batch_fail' && op !== 'test_record') guardInputs(tx, model, p, s.input, s.runs)
  if (op === 'evidence_submit') {
    const isDesign = args.stage === 'design'
    ensure(isDesign ? !approval : !!approval, 'WRONG_PHASE', 'Invalid review stage', 409)
    ensure(
      args.targetDigest === t.targetDigest &&
        s.input.complete &&
        args.sourceSnapshotId === s.input.sourceSnapshotId,
      'STALE_EVIDENCE',
      'Review inputs have changed',
      409,
    )
    const comparison = independence(who, participants(p, args.stage))
    ensure(comparison !== 'same', 'SELF_REVIEW', 'Reviewer is a contributor', 403)
    if (args.verdict === 'passed') {
      ensure(
        includesAll(args.implIds, s.ids) && includesAll(s.ids, args.implIds),
        'REVIEW_INCOMPLETE',
        'Review all impl items',
        409,
      )
      ensure(!args.findings.some((f) => f.blocking && !f.resolution), 'REVIEW_BLOCKED', 'Open findings', 409)
      if (!isDesign)
        ensure(
          !s.strictAcceptance.length &&
            includesAll(
              args.batchIds,
              s.completed.map((b) => b.id),
            ) &&
            includesAll(
              args.testRunIds,
              s.runs.map((r) => r.runId),
            ),
          'REVIEW_INCOMPLETE',
          'Review all batches and tests',
          409,
        )
    }
    const report: Report = {
      id: uid(),
      proposalId: p.id,
      identity: who,
      reviewerId: args.reviewerId,
      independence: comparison,
      input: isDesign ? s.designKey : s.finalKey,
      verdict: args.verdict,
      stage: args.stage,
      implIds: args.implIds,
      summary: args.summary,
      sourceSnapshotId: s.input.sourceSnapshotId,
      batchIds: args.batchIds,
      testRunIds: args.testRunIds,
      findings: args.findings,
      baseRevision: t.baseRevision,
      targetDigest: t.targetDigest,
      formalDigest: t.formalDigest,
      scopeManifestId: digest(t.reviewScope),
      reviewedAt: new Date().toISOString(),
    }
    store.reports.push(report)
    if (isDesign) store.initial = s.input
    return { report, closeImpl: !isDesign && successful(p, report) }
  }
  ensure(
    approval && approval.authorized === args.authorizationId,
    'AUTHORIZATION_REQUIRED',
    'No current authorization',
    403,
  )
  if (op === 'batch_start') {
    ensure(
      s.input.complete && !store.batches.some((b) => b.state === 'active'),
      'BATCH_BLOCKED',
      'Check source and existing batches',
      409,
    )
    ensure(
      args.files.every((f) => inScope(sourcePath(f), p.meta.sourceScope.write)) &&
        includesAll(s.ids, args.implIds) &&
        includesAll(
          p.meta.tests.map((t) => t.id),
          args.tests,
        ),
      'SCOPE_VIOLATION',
      'Unplanned batch inputs',
      403,
    )
    if (!p.meta.documentationOnly)
      ensure(args.implIds.length && args.files.length, 'BATCH_EMPTY', 'Specify work items and files')
    ensure(
      includesAll(args.files, args.deletedFiles) &&
        args.deletedFiles.every((f) => typeof s.input.entries[f] === 'string'),
      'INVALID_DELETION',
      'Only planned files that currently exist may be deleted',
      409,
    )
    if (args.retryOf) {
      const failed = store.batches.find((b) => b.id === args.retryOf && b.state === 'failed')
      ensure(
        failed &&
          !store.batches.some((b) => b.retryOf === failed.id) &&
          includesAll(args.implIds, failed.implIds) &&
          includesAll(args.tests, failed.tests),
        'INVALID_RETRY',
        'Retry must cover the failed items and tests',
        409,
      )
    }
    if (store.initial)
      ensure(!s.unrecorded, 'UNVERIFIED_INPUT', 'Unrecorded changes since prior boundary', 409)
    const batch: Batch = {
      id: uid(),
      state: 'active',
      identity: who,
      participants: [],
      start: s.input,
      implIds: args.implIds,
      files: args.files,
      tests: args.tests,
      retryOf: args.retryOf,
      deletedFiles: args.deletedFiles,
      authorizationId: args.authorizationId,
    }
    store.batches.push(batch)
    return { batch }
  }
  const batch = readyBatch(p, args.authorizationId, args.batchId)
  contribute(batch, actor)
  if (op === 'test_record') {
    if (args.cwd !== '.') safeJoin(ws.projectRoot, sourcePath(args.cwd))
    ensure(
      batch.tests.includes(args.testId) &&
        p.meta.tests.some((t) => t.id === args.testId && t.command === args.command),
      'UNPLANNED_TEST',
      'Test command differs from plan',
      409,
    )
    const { operationId, taskId, stateRevision, proposalRevision, ...data } = args
    const unverifiedReason =
      (!s.input.complete && 'unverified-source') ||
      ((args.outcome !== 'passed' || args.exitCode !== 0) && 'test-not-passed') ||
      (args.sourceSnapshotId !== s.input.sourceSnapshotId && 'stale-source') ||
      (!(Date.parse(args.startedAt) <= Date.parse(args.endedAt)) && 'invalid-test-time') ||
      logIssue(ws, args.log, args.logDigest)
    const run: TestRecord = {
      ...data,
      logDigest: args.logDigest.toLowerCase(),
      runId: uid(),
      verified: !unverifiedReason,
      ...(unverifiedReason ? { unverifiedReason } : {}),
      identity: who,
      afterSnapshotId: s.input.sourceSnapshotId,
    }
    store.tests.push(run)
    return { run }
  }
  const actual = inputChanges(batch.start, s.input)
  if (op === 'batch_complete') {
    ensure(
      s.input.complete &&
        includesAll(batch.files, args.changedFiles) &&
        includesAll(args.changedFiles, actual) &&
        actual.every((file) => s.input.entries[file] !== null || batch.deletedFiles.includes(file)),
      'UNEXPLAINED_CHANGE',
      'Unaccounted file changes',
      409,
      actual,
    )
    ensure(
      batch.tests.every((id) => {
        const run = store.tests.findLast((t) => t.testId === id && t.batchId === batch.id)
        return (
          run?.verified &&
          run.afterSnapshotId === s.input.sourceSnapshotId &&
          !logIssue(ws, run.log, run.logDigest)
        )
      }),
      'FAILED_TEST',
      'Record required tests or fail this batch',
      409,
    )
    batch.state = 'complete'
  } else {
    batch.state = 'failed'
    approval.paused = true
    approval.authorized = null
  }
  Object.assign(batch, { finish: s.input, summary: args.summary, changedFiles: actual })
  return { batch }
}
function pendingReport(p: Proposal, r: Report) {
  return (
    r.verdict === 'passed' &&
    r.independence === 'unknown' &&
    !confirmed(r) &&
    independence(r.identity, participants(p, r.stage)) === 'unknown'
  )
}
export function canConfirm(p: Proposal, s: ReturnType<typeof inspectStrict>, phase: string, report: Report) {
  if (
    !s.input.complete ||
    !pendingReport(p, report) ||
    p.strict.reports.findLast((r) => r.stage === report.stage) !== report
  )
    return false
  if (report.stage === 'design') return phase === 'Draft' && report.input === s.designKey
  return (
    phase === 'Reviewing' &&
    report.input === s.finalKey &&
    !s.strictAcceptance.length &&
    includesAll(
      report.testRunIds,
      s.runs.map((run) => run.runId),
    ) &&
    includesAll(
      report.batchIds,
      s.completed.map((batch) => batch.id),
    )
  )
}
export function confirmReview(p: Proposal, s: ReturnType<typeof inspectStrict>, phase: string, id?: string) {
  const report = p.strict.reports.find((r) => r.id === id)
  ensure(report && pendingReport(p, report), 'INVALID_REVIEW', 'Select a pending report', 409)
  ensure(canConfirm(p, s, phase, report), 'STALE_EVIDENCE', 'Review has expired', 409)
  report.confirmationDigest = fingerprint(report)
  report.confirmed = true
  return report.stage === 'implementation' && successful(p, report)
}

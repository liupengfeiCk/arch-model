import { expect, it } from 'vitest'
import { unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sha } from '../../packages/core/paths.ts'
import type { Actor } from '../../packages/core/strict.ts'
import { agent, base, path, reviewer, workspace } from './scenario.ts'
import { put } from './fixtures.ts'

const file = 'src/app.ts',
  dep = 'deps/input.ts',
  other = 'battle/other.mmd'
const tests = ['unit']
async function setup(deleting = false, additionalWork = false) {
  const w = workspace()
  const { project, ws, create, replace, change, versions, candidate, formal, status, act } = w
  put(join(project, file), 'old')
  put(join(project, dep), 'dependency')
  put(join(ws.archRoot, other), base + '\n')
  const review = async (formalOwner: boolean) =>
    change('review_add', {
      ...(formalOwner ? {} : await versions()),
      path,
      kind: 'impl',
      message: 'update',
      expectedRevision: (formalOwner ? await formal() : await candidate()).revision,
    })
  const prior = deleting ? await review(true) : null
  await create({
    governance: 'strict',
    sourceScope: { read: ['deps'], write: ['src'] },
    deletedDiagrams: deleting ? [path] : [],
  })
  if (!deleting) await replace()
  const implIds = [(prior ?? (await review(false))).reviewId]
  if (additionalWork) {
    const diagram = await w.run('get_diagram', { path: other, proposalId: w.proposalId })
    const { reviewId } = await change('review_add', {
      ...(await versions()),
      path: other,
      kind: 'impl',
      message: 'coordinate dependency',
      expectedRevision: diagram.revision,
    })
    implIds.push(reviewId)
  }
  const meta = (await status()).meta
  await change('proposal_write', {
    ...(await versions()),
    meta: { ...meta, tests: [{ id: 'unit', command: 'test', implIds }] },
  })
  async function evidence(stage: string, who: Actor = reviewer, extra = {}) {
    const s = await status()
    return (
      await change(
        'evidence_submit',
        {
          ...(await versions()),
          stage,
          implIds,
          verdict: 'passed',
          reviewerId: 'reviewer',
          summary: 'ok',
          targetDigest: s.targetDigest,
          sourceSnapshotId: s.strict.input.sourceSnapshotId,
          ...extra,
        },
        who,
      )
    ).report
  }
  await evidence('design')
  await act('approve')
  const { authorizationId } = await act('authorize')
  async function start(rest = {}) {
    const { batch } = await change('batch_start', {
      ...(await versions()),
      authorizationId,
      files: [file],
      tests,
      implIds,
      ...rest,
    })
    return { authorizationId, batchId: batch.id }
  }
  const complete = async (batch: object, changedFiles: string[] = [], who = agent) => {
    put(join(project, 'unit.log'), 'ok')
    const { run } = await change(
      'test_record',
      {
        ...(await versions()),
        ...batch,
        testId: 'unit',
        sourceSnapshotId: (await status()).strict.input.sourceSnapshotId,
        command: 'test',
        cwd: '.',
        startedAt: '2026-12-01',
        endedAt: '2026-12-02',
        exitCode: 0,
        outcome: 'passed',
        log: 'unit.log',
        logDigest: sha('ok'),
      },
      who,
    )
    await change('batch_complete', { ...(await versions()), ...batch, changedFiles, summary: 'done' })
    return run.runId
  }
  const finish = async (who = agent) => {
    const batch = await start()
    put(join(project, file), 'new')
    await w.implement(authorizationId, { batchId: batch.batchId }, who)
    const id = await complete(batch, [file], who)
    return { batchIds: [batch.batchId], testRunIds: [id] }
  }
  return { ...w, start, complete, finish, evidence, implIds }
}

it('R-09: validate raw PowerShell logs, preserve failed runs and recheck the bytes at completion', async () => {
  const w = await setup()
  const batch = await w.start()
  const sourceSnapshotId = (await w.status()).strict.input.sourceSnapshotId
  const record = async (log: string, logDigest: string) =>
    (
      await w.change('test_record', {
        ...(await w.versions()),
        ...batch,
        command: 'test',
        testId: 'unit',
        sourceSnapshotId,
        startedAt: '2026-12-01',
        endedAt: '2026-12-02',
        exitCode: 0,
        outcome: 'passed',
        cwd: '.',
        log,
        logDigest,
      })
    ).run
  const log = 'power.log',
    absolute = join(w.project, log)
  expect(await record(log, sha('x'))).toMatchObject({ verified: false, unverifiedReason: 'log-missing' })
  expect(await record('../outside.log', sha('x'))).toMatchObject({
    verified: false,
    unverifiedReason: 'unsafe-log-path',
  })
  writeFileSync(absolute, 'other')
  expect(await record(log, sha('x'))).toMatchObject({
    verified: false,
    unverifiedReason: 'log-digest-mismatch',
  })
  expect(await record(log, 'xx')).toMatchObject({ verified: false, unverifiedReason: 'invalid-log-digest' })
  const logs = [Buffer.from('成功'), Buffer.from('\uFEFF成功'), Buffer.from('\uFEFF成功\r\n', 'utf16le')]
  for (const bytes of logs) {
    writeFileSync(absolute, bytes)
    expect(await record(log, sha(bytes).toUpperCase())).toMatchObject({
      verified: true,
      logDigest: sha(bytes),
    })
  }
  const complete = async () =>
    w.change('batch_complete', { ...(await w.versions()), ...batch, changedFiles: [], summary: 'passed' })
  writeFileSync(absolute, 'changed')
  await expect(complete()).rejects.toMatchObject({ code: 'FAILED_TEST' })
  writeFileSync(absolute, logs.at(-1)!)
  await complete()
  const runs = (await w.status()).strict.records.tests
  expect(runs.at(-1)).toMatchObject({ current: true, verified: true })
  expect(runs[0]).toMatchObject({ verified: false, unverifiedReason: 'log-missing' })
})
it('R-09: show the reviewer and actual participants without inferring independence from MCP', async () => {
  const w = await setup()
  const result = await w.finish()
  await w.evidence('implementation', { channel: 'mcp', human: false, mcpInstanceId: 'shared' }, result)
  const s = await w.status()
  expect(s.strict.records.reports[0]).toMatchObject({
    identity: { hostSessionId: 'reviewer' },
    independence: 'different',
    participants: expect.arrayContaining([expect.objectContaining({ hostSessionId: 'contributor' })]),
  })
  expect(s.strict.records.reports.at(-1)).toMatchObject({
    identity: { mcpInstanceId: 'shared' },
    identityHints: ['shared-mcp-instance'],
    participants: expect.arrayContaining([expect.objectContaining({ hostSessionId: 'contributor' })]),
    independence: 'unknown',
    confirmable: true,
  })
  expect(s.available).not.toContain('archive')
})
it('R-01: Reviewing and passing checks alone do not grant strict archive eligibility', async () => {
  const w = await setup()
  const result = await w.finish()
  const check = () => w.run('proposal_check', { proposalId: w.proposalId })
  expect(await check()).toMatchObject({
    phase: 'Reviewing',
    passed: true,
    readyForArchive: false,
    blockers: expect.arrayContaining(['implementation-review-required']),
  })
  await w.evidence('implementation', reviewer, result)
  expect((await check()).readyForArchive).toBe(true)
})

it.each(['pause', 'batch_fail'])(
  'C01: %s does not legitimize an edit to a read-only dependency',
  async (op) => {
    const w = await setup()
    const batch = await w.start()
    put(join(w.project, dep), 'unplanned')
    await expect(w.complete(batch)).rejects.toMatchObject({ code: 'UNEXPLAINED_CHANGE' })
    if (op === 'pause') await w.act('pause')
    else
      await w.change('batch_fail', { ...(await w.versions()), ...batch, changedFiles: [], summary: 'failed' })
    const s = await w.status()
    expect(s.strict.records.batches[0].changedFiles).toEqual([dep])
    expect(s.blockers).toContain('unrecorded-source-change')
    await expect(w.act('resume')).rejects.toMatchObject({ code: 'BLOCKED' })
    put(join(w.project, dep), 'dependency')
    const { authorizationId } = await w.act('resume')
    await w.start({ retryOf: batch.batchId, authorizationId })
  },
)
it('C01: restore only unplanned deletions, keeping the permitted work in a failed batch', async () => {
  const w = await setup()
  const b = await w.start()
  put(join(w.project, file), 'partial')
  unlinkSync(join(w.project, dep))
  await w.change('batch_fail', {
    ...(await w.versions()),
    ...b,
    changedFiles: [file],
    summary: 'missing dependency',
  })
  await expect(w.act('resume')).rejects.toMatchObject({ code: 'BLOCKED' })
  put(join(w.project, dep), 'dependency')
  const { authorizationId } = await w.act('resume')
  await w.start({ retryOf: b.batchId, authorizationId })
  expect((await w.status()).strict.input.entries[file]).toBe(sha('partial'))
})
it('C02: a new file is an input to every later batch and its deletion must be planned', async () => {
  const w = await setup()
  const added = 'src/new.ts'
  const b = await w.start({ files: [added] })
  put(join(w.project, added), 'created')
  await w.complete(b, [added])
  const next = await w.start({ files: [added] })
  unlinkSync(join(w.project, added))
  const s = await w.status()
  expect(s.strict.input.entries[added]).toBeNull()
  expect(s.strict.input.complete).toBe(false)
  await expect(w.complete(next, [added])).rejects.toMatchObject({ code: 'UNEXPLAINED_CHANGE' })
})
it('C03: people implementing and recording tests are included even if someone else opened the batch', async () => {
  const w = await setup()
  const result = await w.finish(reviewer)
  await expect(w.evidence('implementation', reviewer, result)).rejects.toMatchObject({ code: 'SELF_REVIEW' })
  await w.evidence('implementation', { ...reviewer, hostSessionId: 'independent' }, result)
  expect((await w.act('archive')).terminal).toBe('Archived')
})
it('C04: confirmation rechecks the log, and a new blocker invalidates final review even after resolution', async () => {
  const w = await setup()
  const runs = await w.finish()
  const report = await w.evidence('implementation', { channel: 'cli', human: false }, runs)
  put(join(w.project, 'unit.log'), 'invalid')
  const stale = await w.status()
  expect(stale.available).not.toContain('confirm-review')
  expect(stale.strict.records.tests[0].current).toBe(false)
  expect(stale.strict.records.tests[0].currentLogIssue).toBe('log-digest-mismatch')
  expect(stale.strict.records.reports.at(-1).confirmable).toBe(false)
  await expect(w.act('confirm-review', { reportId: report.id })).rejects.toMatchObject({
    code: 'STALE_EVIDENCE',
  })
  expect((await w.candidate()).reviews[0].status).toBe('open')
  put(join(w.project, 'unit.log'), 'ok')
  await w.act('confirm-review', { reportId: report.id })
  await w.change('review_add', {
    ...(await w.versions()),
    path,
    kind: 'design',
    expectedRevision: (await w.candidate()).revision,
    message: 'new blocker',
  })
  const d = await w.candidate()
  await w.change('review_resolve', {
    ...(await w.versions()),
    path,
    reviewId: d.reviews[1].id,
    expectedRevision: d.revision,
    expectedThreadDigest: d.reviews[1].threadDigest,
  })
  await expect(w.act('archive')).rejects.toMatchObject({ code: 'BLOCKED' })
  await w.evidence('implementation', reviewer, runs)
  expect((await w.act('archive')).terminal).toBe('Archived')
})
it('C12: moving an approved deletion work item keeps its identity for tests and final closure', async () => {
  const w = await setup(true)
  const batch = await w.start()
  const d = await w.formal()
  const dest = await w.run('get_diagram', { path: other })
  const target = (await w.status()).targetDigest
  await w.human('review_transfer', {
    path,
    expectedRevision: d.revision,
    reviewId: w.implIds[0],
    expectedThreadDigest: d.reviews[0].threadDigest,
    destination: other,
    destinationRevision: dest.revision,
    targets: ['diagram'],
  })
  expect((await w.status()).targetDigest).toBe(target)
  await w.human('diagram_delete', {
    ...(await w.versions()),
    ...batch,
    path,
    expectedRevision: (await w.formal()).revision,
  })
  const id = await w.complete(batch)
  const report = await w.evidence('implementation', reviewer, { batchIds: [batch.batchId], testRunIds: [id] })
  // The human deleting the diagram has no comparable host session.
  expect(report.independence).toBe('unknown')
  await w.act('confirm-review', { reportId: report.id })
  expect((await w.run('get_diagram', { path: other })).reviews[0]).toMatchObject({
    status: 'resolved',
    originReviewId: w.implIds[0],
  })
  expect((await w.act('archive')).terminal).toBe('Archived')
})
it('C07: a partial assignment cannot report results for another work item in the same batch', async () => {
  const w = await setup(false, true)
  const batch = await w.start()
  const { taskId } = await w.human('task_create', {
    ...(await w.versions()),
    ...batch,
    mode: 'implement',
    diagrams: [{ path, revision: (await w.candidate()).revision }],
  })
  for (const op of ['batch_fail', 'batch_complete'] as const)
    await expect(
      w.change(op, { ...(await w.versions()), ...batch, taskId, summary: 'done', changedFiles: [] }),
    ).rejects.toMatchObject({ code: 'TASK_SCOPE' })
  expect((await w.status()).strict.records.batches[0].state).toBe('active')
})
it('C12: explicitly transfer open impl to the deletion record without a destination', async () => {
  const w = await setup(true)
  const batch = await w.start()
  const request = { ...(await w.versions()), ...batch, path, expectedRevision: (await w.formal()).revision }
  await expect(w.human('diagram_delete', request)).rejects.toMatchObject({ code: 'OPEN_REVIEWS' })
  await w.human('diagram_delete', { ...request, transferImpl: true })
  expect((await w.candidate()).reviews[0]).toMatchObject({ status: 'open', ownerProposalId: w.proposalId })
  const id = await w.complete(batch)
  const report = await w.evidence('implementation', reviewer, { batchIds: [batch.batchId], testRunIds: [id] })
  await w.act('confirm-review', { reportId: report.id })
  expect((await w.candidate()).reviews[0].status).toBe('resolved')
  expect((await w.act('archive')).terminal).toBe('Archived')
})
it('C18: local ids may repeat across diagrams, closed historical impl items do not join a new plan', async () => {
  const w = workspace()
  for (const name of [path, other])
    put(
      join(w.ws.archRoot, name),
      base +
        '\n%% @review id=r1 author=human kind=impl status=resolved targets=diagram | old\n%% @review id=r2 author=human kind=impl status=open targets=diagram | new\n',
    )
  await w.create({ governance: 'strict' })
  await w.replace()
  const s = await w.status()
  expect(s.impl.map((x: any) => x.reviewId)).toEqual(['r2', 'r2'])
  expect(new Set(s.strict.ids).size).toBe(2)
  expect(s.blockers).not.toContain('ambiguous-impl-id')
})

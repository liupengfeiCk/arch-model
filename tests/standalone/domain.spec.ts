import { expect, it } from 'vitest'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Engine } from '../../packages/core/engine.ts'
import type { Actor } from '../../packages/core/strict.ts'
import { uid, sha } from '../../packages/core/paths.ts'
import { fixture, put } from './fixtures.ts'
import type { Op } from '../../packages/contracts/index.ts'
import { workspace, path, base, next, person, agent, reviewer, restart } from './scenario.ts'
it('R-06: both sides of a rendered compound edge support reviews', async () => {
  const { ws, change, formal, run } = workspace()
  put(
    join(ws.archRoot, path),
    'flowchart LR\nA & B --> C & D\nclick B href "https://example.com"\nclick C "mailto:team@example.com"',
  )
  const diagram = await formal()
  await change('review_add', {
    path,
    kind: 'question',
    targets: ['B', 'D'],
    message: 'Which path?',
    expectedRevision: diagram.revision,
  })
  expect((await formal()).reviews[0].targets).toEqual(['B', 'D'])
  expect(await run('diagram_check', {})).toMatchObject({ passed: true })
})
it('A03-05,A13,A17: sparse candidate reviews, stale replies, idempotent retries', async () => {
  const { run, change, human, proposalId, versions, create, formal, candidate, ws } = workspace()
  const before = await formal()
  const op = {
    operationId: uid(),
    path,
    kind: 'question',
    targets: ['A', 'B'],
    message: 'Why?',
    expectedRevision: before.revision,
  }
  const { reviewId } = await change('review_add', op)
  expect(reviewId).toMatch(/^r-[a-z0-9]{8}$/)
  expect((await change('review_add', op)).reviewId).toBe(reviewId)
  await expect(change('review_add', { ...op, operationId: uid() })).rejects.toMatchObject({
    code: 'REVISION_CONFLICT',
  })
  await expect(change('review_add', { ...op, message: 'other' })).rejects.toMatchObject({
    code: 'OPERATION_CONFLICT',
  })
  await create()
  const draft = await candidate()
  expect(draft.reviews[0].ownerProposalId).toBeNull()
  await change('review_add', {
    ...(await versions()),
    path,
    kind: 'proposal',
    message: 'consider',
    expectedRevision: draft.revision,
  })
  expect(existsSync(join(ws.archRoot, '.evolve', proposalId, path))).toBe(false)
  expect((await candidate()).reviews).toHaveLength(2)
  const doc = await formal()
  const task = await human('task_create', {
    mode: 'read-only',
    diagrams: [{ path, revision: doc.revision, nodeIds: ['A'] }],
  })
  expect((await run('task_check', { taskId: task.taskId })).mode).toBe('read-only')
  await change('review_reply', {
    path,
    reviewId,
    message: 'OK',
    expectedRevision: doc.revision,
    expectedThreadDigest: doc.reviews[0].threadDigest,
  })
  expect((await candidate()).reviews[0].replies[0].message).toBe('OK')
  await expect(run('task_get', { taskId: task.taskId })).rejects.toMatchObject({ code: 'TASK_STALE' })
})
it('A28,A31,A34,A42: standard converges without evidence, rechecks on restart, preserves siblings and restores a draft', async () => {
  const { ws, create, replace, status, act, implement, run, human, proposalId } = workspace()
  await create()
  await create({}, 'sibling')
  await replace()
  expect((await status()).remaining).toEqual([path])
  const { authorizationId } = await act('approve')
  expect(authorizationId).toBeTruthy()
  expect((await status()).phase).toBe('Converging')
  await implement(authorizationId)
  expect((await status()).phase).toBe('Reviewing')
  expect(existsSync(join(ws.archRoot, '.evolve', proposalId, '.evidence'))).toBe(false)
  await restart(ws)
  expect((await status()).phase).toBe('Reviewing')
  const result = await act('archive')
  expect(result.terminal).toBe('Archived')
  expect((await run('proposal_list')).items.map((p: any) => p.id)).toEqual(['sibling'])
  const { archives } = await run('recovery_list', {}, person)
  expect(archives).toHaveLength(1)
  const request = { archiveId: result.archiveId, action: 'restore', proposalId: 'restored' }
  const preview = await human('recovery_action', request)
  await human('recovery_action', { ...request, previewDigest: preview.previewDigest })
  expect((await run('proposal_get', { proposalId: 'restored' })).phase).toBe('Draft')
})
it('A08,A15,A16: an approved snapshot cannot be silently updated or escalated', async () => {
  const { ws, create, replace, act, implement, status, proposalId } = workspace()
  await create()
  await replace()
  await act('approve', { lockOnly: true })
  await expect(implement('fake')).rejects.toMatchObject({ code: 'AUTHORIZATION_REQUIRED' })
  const a = await act('authorize')
  writeFileSync(join(ws.archRoot, '.evolve', proposalId, path), base)
  expect((await status()).blockers).toContain('target-changed')
  await expect(implement(a.authorizationId)).rejects.toMatchObject({ code: 'APPROVAL_STALE' })
  await expect(act('archive')).rejects.toMatchObject({ code: 'BLOCKED' })
})
it('R-01 A34: a failed test blocks acceptance, not implementation or a valid diagram check', async () => {
  const { create, replace, act, status, implement, change, formal, run, proposalId } = workspace()
  await create()
  await replace()
  const { authorizationId } = await act('approve')
  const { reviewId } = await change('review_add', {
    path,
    kind: 'drift',
    testFailure: true,
    message: 'failed',
    expectedRevision: (await formal()).revision,
  })
  await implement(authorizationId)
  expect(await run('proposal_check', { proposalId })).toMatchObject({
    phase: 'Converging',
    target: { passed: true },
    formal: { passed: true },
    passed: true,
    readyForArchive: false,
    blockers: expect.arrayContaining(['open-reviews', 'failed-test']),
  })
  async function ctx() {
    const doc = await formal()
    return {
      path,
      reviewId,
      expectedRevision: doc.revision,
      expectedThreadDigest: doc.reviews[0].threadDigest,
    }
  }
  await expect(change('review_resolve', { ...(await ctx()), rerunPassed: true })).rejects.toMatchObject({
    code: 'TEST_FAILED',
  })
  await change('review_reply', { ...(await ctx()), message: 'rerun passed' })
  await change('review_resolve', { ...(await ctx()), rerunPassed: true })
  expect((await status()).phase).toBe('Reviewing')
  expect((await run('proposal_check', { proposalId })).readyForArchive).toBe(true)
})
it('A09,A22,A28,A36: strict requires design, batch, verified log, final review and unchanged source', async () => {
  const { project, create, change, replace, act, status, implement, versions, candidate } = workspace()
  put(join(project, 'src', 'file.ts'), 'before')
  await create({
    governance: 'strict',
    sourceScope: { write: ['src'] },
    tests: [{ id: 'unit', command: 'test', implIds: [] }],
  })
  await replace()
  const { reviewId } = await change('review_add', {
    ...(await versions()),
    path,
    kind: 'impl',
    message: 'change file',
    expectedRevision: (await candidate()).revision,
  })
  const meta = (await status()).meta
  const implIds = [reviewId]
  meta.tests[0].implIds = implIds
  await change('proposal_write', { ...(await versions()), meta })
  await expect(act('approve')).rejects.toMatchObject({ code: 'BLOCKED' })
  const review = async (stage: string, who: Actor, rest = {}) => {
    const s = await status()
    return change(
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
        ...rest,
      },
      who,
    )
  }
  await expect(review('design', agent)).rejects.toMatchObject({ code: 'SELF_REVIEW' })
  await review('design', reviewer)
  expect((await act('approve')).authorizationId).toBeNull()
  const { authorizationId } = await act('authorize')
  const { batch } = await change('batch_start', {
    ...(await versions()),
    authorizationId,
    files: ['src/file.ts'],
    tests: ['unit'],
    implIds,
  })
  put(join(project, 'src/file.ts'), 'after')
  await implement(authorizationId, { batchId: batch.id })
  put(join(project, 'unit.log'), 'ok')
  const context = { authorizationId, batchId: batch.id }
  const sourceSnapshotId = (await status()).strict.input.sourceSnapshotId
  const { run } = await change('test_record', {
    ...(await versions()),
    ...context,
    sourceSnapshotId,
    testId: 'unit',
    command: 'test',
    cwd: '.',
    startedAt: '2026-12-01',
    endedAt: '2026-12-02',
    exitCode: 0,
    outcome: 'passed',
    log: 'unit.log',
    logDigest: sha('ok'),
  })
  expect(run.verified).toBe(true)
  await change('batch_complete', {
    ...(await versions()),
    ...context,
    summary: 'done',
    changedFiles: ['src/file.ts'],
  })
  expect((await status()).phase).toBe('Reviewing')
  await review('implementation', reviewer, { batchIds: [batch.id], testRunIds: [run.runId] })
  expect((await status()).blockers).toEqual([])
  put(join(project, 'src/file.ts'), 'another')
  await expect(act('archive')).rejects.toMatchObject({ code: 'BLOCKED' })
  put(join(project, 'src/file.ts'), 'after')
  expect((await act('archive')).terminal).toBe('Archived')
})

it('A06 A14 A19 A32: refuses dangling links and missing paths but isolates unrelated syntax errors', async () => {
  const { ws, create, run, status, act, change, versions } = workspace()
  const other = join(ws.archRoot, 'shared', 'root.mmd')
  put(other, 'flowchart LR\nA-->B\nclick A href "../battle/domain.mmd"')
  put(join(ws.archRoot, 'legacy', 'broken.mmd'), 'bogus')
  await expect(create({ deletedDiagrams: ['battle2/old.mmd'] })).rejects.toMatchObject({
    code: 'SCOPE_VIOLATION',
  })
  await create({ deletedDiagrams: [path] })
  expect((await status()).targetCheck.failures).toContainEqual(
    expect.objectContaining({ path: 'shared/root.mmd', stage: 'link' }),
  )
  const partial = await run('diagram_check', { paths: [path, 'battle/nope.mmd'] })
  expect(partial.missingPaths).toEqual(['battle/nope.mmd'])
  expect(partial.complete).toBe(false)
  expect(partial.scannedPaths).toEqual([path])
  expect((await run('diagram_check')).passed).toBe(false)
  await expect(act('approve')).rejects.toMatchObject({ code: 'BLOCKED' })
  const current = await status()
  await change('proposal_write', { ...(await versions()), meta: { ...current.meta, deletedDiagrams: [] } })
  const inherited = await run('get_diagram', { path, proposalId: 'alpha' })
  await change('diagram_write', {
    ...(await versions()),
    intent: 'candidate',
    path,
    body: next,
    mode: 'replace',
    expectedRevision: null,
    expectedSourceRevision: inherited.sourceRevision,
  })
  const target = (await status()).targetCheck
  expect(target.passed).toBe(true)
  for (const check of ['proposal_check', 'diagram_check'] as const)
    expect(await run(check, { proposalId: 'alpha' })).toMatchObject({
      passed: true,
      phase: 'Draft',
      readyForArchive: false,
      target,
    })
  expect((await run('diagram_check', { allProposals: true })).passed).toBe(false)
  expect((await run('proposal_check', { proposalId: 'alpha', paths: ['legacy'] })).passed).toBe(false)
  await act('approve')
})
it('R-01 A19: empty view requires explicit approval of a non-empty deletion manifest', async () => {
  const { create, run, status, act, formal, human, versions } = workspace()
  await create({ deletedDiagrams: [path], emptyTarget: true })
  expect(await run('proposal_check', { proposalId: 'alpha' })).toMatchObject({
    phase: 'Draft',
    target: { passed: false, status: 'empty' },
    formal: { passed: true, scannedPaths: [path] },
    emptyDeletion: true,
    deletedDiagrams: [path],
    passed: true,
    readyForArchive: false,
  })
  const { authorizationId } = await act('approve')
  await human('diagram_delete', {
    ...(await versions()),
    path,
    authorizationId,
    expectedRevision: (await formal()).revision,
  })
  expect((await status()).emptyDeletion).toBe(true)
  expect((await run('diagram_check')).passed).toBe(false)
  expect(await run('proposal_check', { proposalId: 'alpha' })).toMatchObject({
    target: { passed: false, status: 'empty' },
    formal: { passed: false, status: 'empty' },
    emptyDeletion: true,
    deletedDiagrams: [path],
    passed: true,
    readyForArchive: true,
  })
  expect((await act('archive')).terminal).toBe('Archived')
})
it('A21 A23: malformed approved metadata prevents writes; legacy preview is byte preserving', async () => {
  const { ws, run, create, act, replace, proposalId } = workspace()
  await create()
  await create({}, 'other')
  await replace()
  await act('approve')
  const file = join(ws.archRoot, '.evolve', proposalId, 'proposal.yml')
  put(file, 'title: [')
  expect((await run('get_status')).recoveryRequired).toBe(true)
  expect((await run('get_tree')).diagrams).toHaveLength(1)
  await expect(create({}, 'third')).rejects.toMatchObject({ code: 'RECOVERY_REQUIRED' })
  expect(readFileSync(file, 'utf8')).toBe('title: [')
})
it('A23: upgrades legacy diagrams only with explicit choices; keeps unknown fields and original backup', async () => {
  const { ws, run, human } = workspace()
  const legacy = join(ws.archRoot, '.evolve', 'old')
  put(join(legacy, 'proposal.yml'), 'title: Legacy\nstatus: approved\nscope: []\ncustom: 42\n')
  put(join(legacy, path), next + '\n%% @review id=r3 author=human kind=impl status=open targets=A | legacy')
  const [preview] = await run('migration_preview', { proposalId: 'old' }, person)
  expect(preview.proposal.custom).toBe(42)
  expect(existsSync(join(legacy, '.manifest.json'))).toBe(false)
  const { proposalId, backupId } = await human('migration_apply', {
    proposalId: 'old',
    previewDigest: preview.previewDigest,
    scope: ['battle'],
    choices: { [path]: 'replace' },
    baselineConfirmed: true,
  })
  expect(existsSync(join(ws.archives, 'migration-' + backupId, 'legacy.json'))).toBe(true)
  const summary = await run('proposal_get', { proposalId })
  expect(summary.meta.custom).toBe(42)
  expect(summary.phase).toBe('Draft')
  expect(summary.threads[0].id).toBe('r3')
})
it('A24: pause and replace revoke the old generation, abort never rolls code back', async () => {
  const { create, replace, act, implement, run, human, versions, change, formal } = workspace()
  await create()
  await replace()
  await create({}, 'beta')
  const beta = async () => {
    const { proposalRevision, stateRevision, previewDigest } = await run('proposal_diff', {
      proposalId: 'beta',
    })
    return { proposalId: 'beta', proposalRevision, stateRevision, previewDigest, confirmed: true }
  }
  const b = await beta()
  await change('diagram_write', {
    proposalId: 'beta',
    proposalRevision: b.proposalRevision,
    stateRevision: b.stateRevision,
    path,
    expectedRevision: null,
    mode: 'replace',
    intent: 'candidate',
    body: 'flowchart TD\n A-->B',
    expectedSourceRevision: (await formal()).revision,
  })
  const { authorizationId } = await act('approve')
  await act('pause')
  await expect(implement(authorizationId)).rejects.toMatchObject({ code: 'AUTHORIZATION_REQUIRED' })
  const resume = await act('resume')
  expect(resume.authorizationId).not.toBe(authorizationId)
  await human('proposal_action', {
    ...(await beta()),
    prior: await versions(),
    action: 'replace',
    lockOnly: true,
  })
  const after = await run('proposal_get', { proposalId: 'beta' })
  expect(after.authorizationId).toBeNull()
  await human('proposal_action', { ...(await beta()), action: 'abort', reason: 'new direction' })
  expect((await run('proposal_list')).items).toHaveLength(0)
  expect((await formal()).body).toBe(base)
})
it('A27 A35: detects parallel changes and stale rebase, protects stricter defaults and freezes approval', async () => {
  const { create, replace, act, ws, status, versions, human } = workspace()
  await create()
  await replace()
  const file = join(ws.archRoot, path)
  put(file, 'flowchart LR\nA-->C')
  expect((await status()).conflicts).toEqual([path])
  const stale = await versions()
  put(file, 'flowchart LR\nA-->D')
  await expect(human('proposal_rebase', { ...stale, choices: { [path]: 'keep' } })).rejects.toMatchObject({
    code: 'REVISION_CONFLICT',
  })
  await human('proposal_rebase', { ...(await versions()), choices: { [path]: 'keep' } })
  expect((await status()).conflicts).toEqual([])
  await expect(act('approve', { governance: 'strict' })).rejects.toMatchObject({ code: 'GOVERNANCE_CHANGED' })
  const draft = { ...(await versions()), previewDigest: (await status()).previewDigest }
  const config = join(ws.archRoot, 'config.yml')
  put(config, 'governance: strict')
  await expect(human('proposal_action', { ...draft, action: 'approve' })).rejects.toMatchObject({
    code: 'REVISION_CONFLICT',
  })
  await expect(create({ governance: 'standard' }, 'other')).rejects.toMatchObject({ code: 'DOWNGRADE' })
  put(config, 'governance: standard')
  await act('approve')
  put(config, 'governance: strict')
  expect((await status()).governance).toBe('standard')
})
it('A36: a changed input invalidates pending confirmation; session labels never count as independent identities', async () => {
  const { create, change, replace, act, versions, status, formal } = workspace()
  await create({ governance: 'strict', documentationOnly: 'only documentation' })
  await replace()
  const submit = async () => {
    const s = await status()
    return change(
      'evidence_submit',
      {
        ...(await versions()),
        stage: 'design',
        implIds: [],
        verdict: 'passed',
        reviewerId: 'reviewer',
        summary: 'checked',
        targetDigest: s.targetDigest,
        sourceSnapshotId: s.strict.input.sourceSnapshotId,
      },
      { channel: 'cli', human: false, sessionTag: 'other' },
    )
  }
  const { report } = await submit()
  expect(report.independence).toBe('unknown')
  await expect(act('approve')).rejects.toMatchObject({ code: 'BLOCKED' })
  await change('review_add', {
    path,
    expectedRevision: (await formal()).revision,
    kind: 'question',
    message: 'changed',
  })
  await expect(act('confirm-review', { reportId: report.id })).rejects.toMatchObject({
    code: 'STALE_EVIDENCE',
  })
  const doc = await formal()
  await change('review_resolve', {
    path,
    expectedRevision: doc.revision,
    reviewId: doc.reviews[0].id,
    expectedThreadDigest: doc.reviews[0].threadDigest,
  })
  await expect(act('confirm-review', { reportId: report.id })).rejects.toMatchObject({
    code: 'STALE_EVIDENCE',
  })
})
it('A39: remaps collisions only on transfer and carries replies across diagrams', async () => {
  const { ws, human, formal, run } = workspace()
  const target = 'battle/b.mmd'
  put(join(ws.archRoot, path), base + '\n%% @review id=r3 targets=A | transfer\n%% @reply to=r3 | yes')
  put(join(ws.archRoot, target), base + '\n%% @review id=r3 targets=B | original')
  const first = await formal(),
    second = await run('get_diagram', { path: target })
  await human('review_transfer', {
    path,
    reviewId: 'r3',
    expectedRevision: first.revision,
    expectedThreadDigest: first.reviews[0].threadDigest,
    destination: target,
    destinationRevision: second.revision,
    targets: ['B'],
  })
  const moved = (await run('get_diagram', { path: target })).reviews
  expect((await formal()).reviews).toEqual([])
  expect(moved[0].id).toBe('r3')
  expect(moved[1].originReviewId).toBe('r3')
  expect(moved[1].id).toMatch(/^r-/)
  expect(moved[1].replies[0].message).toBe('yes')
})

it('A37 A42: handoff writes return successor versions, external change makes task stale', async () => {
  const { create, candidate, versions, human, run, change, formal, ws, proposalId } = workspace()
  await create()
  const c = await candidate()
  const task = await human('task_create', {
    ...(await versions()),
    mode: 'design',
    diagrams: [{ path, revision: c.revision, nodeIds: ['A'] }],
  })
  const first = await change('diagram_write', {
    ...(await versions()),
    taskId: task.taskId,
    path,
    intent: 'candidate',
    mode: 'replace',
    expectedRevision: null,
    expectedSourceRevision: (await formal()).revision,
    body: next,
  })
  expect(first.next.revision).toBe((await candidate()).revision)
  const current = await run('task_check', { taskId: task.taskId })
  expect(current.proposalRevision).toBe(first.next.proposalRevision)
  const second = {
    ...(await versions()),
    path,
    taskId: task.taskId,
    kind: 'proposal',
    message: 'follow-up',
    expectedRevision: first.next.revision,
  }
  await change('review_add', second)
  put(join(ws.archRoot, '.evolve', proposalId, path), 'flowchart LR\nA-->Z')
  await expect(change('review_add', second)).rejects.toMatchObject({ code: 'TASK_STALE' })
})

it('A27 A32: rebase captures a new dependency and uses the same digest as the diagram API', async () => {
  const { ws, create, change, formal, status, act, human, versions } = workspace()
  put(join(ws.archRoot, 'shared/events.mmd'), 'flowchart LR\nEvent-->Player')
  await create()
  const original = await formal()
  await change('diagram_write', {
    ...(await versions()),
    intent: 'candidate',
    path,
    body: next + '\nclick A href "../shared/events.mmd"',
    mode: 'replace',
    expectedRevision: null,
    expectedSourceRevision: original.revision,
  })
  expect((await status()).blockers).toContain('rebase-required')
  await human('proposal_rebase', { ...(await versions()), choices: {} })
  const s = await status()
  expect(s.blockers).toEqual([])
  expect(s.entries.find((e: any) => e.path === path).base).toEqual(original.bodyDigest)
  expect(s.entries.find((e: any) => e.path === 'shared/events.mmd').category).toBe('dependency')
  await act('approve')
  put(join(ws.archRoot, 'shared/events.mmd'), 'flowchart LR\nPlayer-->Event')
  expect((await status()).blockers).toContain('baseline-changed')
})
it('A42: an old approval preview cannot archive after a new blocking review', async () => {
  const { create, change, formal, status, act, human, versions, replace, implement } = workspace()
  await create()
  await replace()
  const { authorizationId } = await act('approve')
  const result = await implement(authorizationId)
  expect(result.next.phase).toBe('Reviewing')
  const old = { ...(await versions()), previewDigest: (await status()).previewDigest }
  await change('review_add', {
    path,
    expectedRevision: (await formal()).revision,
    kind: 'question',
    message: '仍  需\n核验',
  })
  await expect(human('proposal_action', { ...old, action: 'archive' })).rejects.toMatchObject({
    code: 'REVISION_CONFLICT',
  })
  expect((await formal()).reviews[0].message).toBe('仍 需 核验')
  await expect(act('archive')).rejects.toMatchObject({ code: 'BLOCKED' })
})

it('A09 A24 A28 A38: retries keep the work and tests after a pause, multiple failures and stale inputs', async () => {
  const { project, create, change, replace, act, status, versions, candidate, implement } = workspace()
  const file = 'src/files.ts',
    files = [file],
    tests = ['test']
  put(join(project, file), 'v1')
  await create({ governance: 'strict', sourceScope: { write: ['src'] } })
  await replace()
  const { reviewId } = await change('review_add', {
    ...(await versions()),
    path,
    kind: 'impl',
    message: 'work',
    expectedRevision: (await candidate()).revision,
  })
  const implIds = [reviewId]
  const meta = (await status()).meta
  meta.tests = [{ id: 'test', command: 'node --test', implIds }]
  await change('proposal_write', { ...(await versions()), meta })
  const initial = await status()
  const review = {
    stage: 'design',
    verdict: 'passed',
    reviewerId: 'design',
    summary: 'ok',
    targetDigest: initial.targetDigest,
    sourceSnapshotId: initial.strict.input.sourceSnapshotId,
  }
  await expect(
    change('evidence_submit', { ...(await versions()), ...review, implIds: [] }, reviewer),
  ).rejects.toMatchObject({ code: 'REVIEW_INCOMPLETE' })
  await change('evidence_submit', { ...(await versions()), ...review, implIds }, reviewer)
  await act('approve')
  let { authorizationId } = await act('authorize')
  const start = async (retryOf?: string, planned = tests) =>
    change('batch_start', { ...(await versions()), authorizationId, implIds, files, tests: planned, retryOf })
  const one = (await start()).batch
  await act('pause')
  expect((await status()).strict.records.batches[0].state).toBe('failed')
  authorizationId = (await act('resume')).authorizationId
  await expect(start(one.id, [])).rejects.toMatchObject({ code: 'INVALID_RETRY' })
  const two = (await start(one.id)).batch
  put(join(project, 'tests.log'), 'fail')
  const run = async (batchId: string, sourceSnapshotId: string, exitCode: number) =>
    change('test_record', {
      ...(await versions()),
      authorizationId,
      batchId,
      sourceSnapshotId,
      testId: 'test',
      command: 'node --test',
      cwd: '.',
      startedAt: '2026-12-01',
      endedAt: '2026-12-02',
      exitCode,
      outcome: exitCode ? 'failed' : 'passed',
      log: 'tests.log',
      logDigest: sha(exitCode ? 'fail' : 'ok'),
    })
  await run(two.id, initial.strict.input.sourceSnapshotId, 1)
  const finish = async (op: Op, batchId: string) =>
    change(op, { ...(await versions()), authorizationId, batchId, changedFiles: files, summary: 'result' })
  await expect(finish('batch_complete', two.id)).rejects.toMatchObject({ code: 'FAILED_TEST' })
  await finish('batch_fail', two.id)
  authorizationId = (await act('resume')).authorizationId
  const three = (await start(two.id)).batch
  put(join(project, file), 'new')
  put(join(project, 'tests.log'), 'ok')
  const old = await run(three.id, initial.strict.input.sourceSnapshotId, 0)
  expect(old.run.verified).toBe(false)
  await implement(authorizationId, { batchId: three.id })
  expect((await status()).blockers).toContain('batch-failed')
  await run(three.id, (await status()).strict.input.sourceSnapshotId, 0)
  await finish('batch_complete', three.id)
  const latest = await status()
  expect(latest.phase).toBe('Reviewing')
  expect(latest.strict.records.batches.map((b: any) => b.state)).toEqual(['failed', 'failed', 'complete'])
  put(join(project, 'tests.log'), 'damaged')
  expect((await status()).blockers).toContain('test-required:test')
})

it('A10 A31: copies before deletion, replays an interrupted archive and imports only a new draft', async () => {
  const { ws, create, replace, act, implement, run, human, proposalId } = workspace()
  await create()
  await create({}, 'brother')
  await replace()
  const { authorizationId } = await act('approve')
  await implement(authorizationId)
  const sibling = join(ws.archRoot, '.evolve/brother/proposal.yml')
  const other = readFileSync(sibling)
  const { Transaction } = await import('../../packages/core/storage.ts')
  const { vi } = await import('vitest')
  const commit = Transaction.prototype.commit
  const spy = vi.spyOn(Transaction.prototype, 'commit').mockImplementationOnce(function (
    this: InstanceType<typeof Transaction>,
    id,
  ) {
    return commit.call(this, id, () => {
      throw Error('simulated power loss')
    })
  })
  try {
    await expect(act('archive')).rejects.toThrow('simulated power loss')
  } finally {
    spy.mockRestore()
  }
  expect(existsSync(join(ws.archRoot, '.evolve/alpha/proposal.yml'))).toBe(true)
  const interrupted = await run('recovery_list', {}, person)
  expect(interrupted.changes[0]).toMatchObject({ zone: 'archives', status: 'applied' })
  await restart(ws)
  expect((await run('proposal_list')).items.map((p: any) => p.id)).toEqual(['brother'])
  expect(readFileSync(sibling)).toEqual(other)
  const { archives } = await run('recovery_list', {}, person)
  const archiveId = archives[0].archiveId
  const manifest = await run('archive_export', { archiveId, confirmed: false }, person)
  expect(manifest.files).toContain('overrides/' + path)
  await expect(
    run('archive_export', { archiveId, confirmed: true, previewDigest: 'expired' }, person),
  ).rejects.toMatchObject({ code: 'STALE_PREVIEW' })
  const bundle = await run(
    'archive_export',
    { archiveId, confirmed: true, previewDigest: manifest.previewDigest },
    person,
  )
  expect(bundle.source).toBe(proposalId)
  expect(bundle.files['overrides/' + path]).toBe(sha(next))
  expect(JSON.stringify(bundle)).not.toContain(authorizationId)
  const destination = fixture({ [path]: base + '\n' })
  await restart(destination.ws)
  const request = { proposalId: 'copy', bundle }
  const preview = await human('proposal_import', request)
  expect(preview.threeWay).toMatchObject([{ path, base, current: base, target: next }])
  expect((await run('proposal_list')).items).toHaveLength(0)
  const tampered = structuredClone(bundle)
  tampered.overrides[path] = base
  await expect(human('proposal_import', { ...request, bundle: tampered })).rejects.toMatchObject({
    code: 'ARCHIVE_INVALID',
  })
  await human('proposal_import', { ...request, previewDigest: preview.previewDigest })
  expect(await run('proposal_get', { proposalId: 'copy' })).toMatchObject({
    phase: 'Draft',
    authorizationId: null,
  })
  await expect(human('proposal_import', request)).rejects.toMatchObject({ code: 'ID_TAKEN' })
})
it('R2-02: routes in flowcharts, summaries and reviews survive active and archived exports', async () => {
  const w = workspace()
  const body =
    'flowchart LR\nAPI["GET /users/profile"] --> Feed["/home/feed"]\nFeed --> More["GET /home/feed/latest"]'
  const summary = '统一 /users/profile 鉴权，访问 GET /home/feed 或 GET /home/feed/latest'
  const message = '检查 /users/profile 和 POST /private/chat/messages'
  put(join(w.ws.archRoot, path), body)
  await w.create({ summary })
  await w.change('review_add', {
    ...(await w.versions()),
    path,
    kind: 'proposal',
    message,
    expectedRevision: (await w.candidate()).revision,
  })
  expect((await w.status()).targetCheck.passed).toBe(true)
  const { proposalId } = w
  const { previewDigest } = await w.run('proposal_export', { proposalId, confirmed: false }, person)
  const bundle = await w.run('proposal_export', { proposalId, confirmed: true, previewDigest }, person)
  expect(bundle.base[path]).toBe(body)
  expect(bundle.meta.summary).toBe(summary)
  expect(bundle.reviews[path][0].message).toBe(message)
  const { archiveId } = await w.act('discard')
  const preview = await w.run('archive_export', { archiveId, confirmed: false }, person)
  const archived = await w.run(
    'archive_export',
    { archiveId, confirmed: true, previewDigest: preview.previewDigest },
    person,
  )
  expect(archived).toEqual(bundle)
})
it('R2-02: route recognition does not exempt adjacent files, query values, or credentials', async () => {
  const w = workspace()
  for (const [index, summary] of [
    'GET /Users/alice/repo',
    'GET /home/alice/notes.md',
    'GET /tmp/cache/result.json',
    'GET /home/feed/latest?log=/tmp/private.log',
    'GET /home/feed/latest?log=/home/alice',
    'GET /home/feed/latest /home/alice/private',
    'GET /home/feed/latest C:\\Users\\dev\\file',
    'GET /home/feed/latest \\\\server\\share',
    'GET /home/feed/latest Bearer sample-token',
  ].entries()) {
    const proposalId = 'unsafe-' + index
    await w.create({ summary }, proposalId)
    await expect(w.run('proposal_export', { proposalId, confirmed: false }, person)).rejects.toMatchObject({
      code: 'SENSITIVE_DATA',
    })
  }
})
it('R-05 R2-02: sequence route messages are portable and retain the complete text', async () => {
  const { ws, create, run, proposalId } = workspace()
  const body = [
    'sequenceDiagram',
    'Client->>S:/api/v1/status',
    'User->>Web: /home/feed',
    'User->>Web: GET /users/profile',
    'User->>Web: GET /home/feed/latest',
    'Note over Web: GET /users/profile',
    'Web-->>S: GET /users/42/profile',
    'User->>Web: /private/chat',
    'User->>Web: /tmp/upload',
  ].join('\n')
  put(join(ws.archRoot, path), body)
  await create()
  expect(await run('proposal_check', { proposalId })).toMatchObject({ passed: true })
  const { previewDigest } = await run('proposal_export', { proposalId, confirmed: false }, person)
  const bundle = await run('proposal_export', { proposalId, confirmed: true, previewDigest }, person)
  expect(bundle.base[path]).toBe(body)
})
it('R-05 R2-02: recognizing routes never suppresses unrelated local paths or credentials', async () => {
  const { ws, create, run } = workspace()
  const messages = [
    'C:\\Users\\dev\\file',
    'C:/work/private',
    '/Users/alice/secret',
    '/home/alice/secret',
    '/tmp/secrets.json',
    '\\\\server\\share',
    'GET /users/profile Bearer private-value',
    'GET /users/42/profile?log=/tmp/private.log',
    'GET /home/feed/latest?log="/tmp/local"',
    'GET /home/feed/latest?log=[/tmp/local]',
    'GET /home/feed/latest?log=(/tmp/local)',
    '/home/feed /private/notes.txt',
    'sk-0123456789abcdef',
    'Bearer private-value',
  ]
  for (const [index, value] of messages.entries()) {
    const proposalId = 'item-' + index
    put(join(ws.archRoot, path), 'sequenceDiagram\nUser->>S:' + value)
    await create({}, proposalId)
    await expect(run('proposal_export', { proposalId, confirmed: false }, person)).rejects.toMatchObject({
      code: 'SENSITIVE_DATA',
    })
  }
})
it('A31: rejects sharing private extensions and local absolute paths', async () => {
  const { create, run } = workspace()
  await create({ sessionToken: 'personal' })
  await create({ summary: 'local C:\\Users\\dev\\files' }, 'beta')
  for (const proposalId of ['alpha', 'beta']) {
    await expect(run('proposal_export', { proposalId, confirmed: true }, person)).rejects.toMatchObject({
      code: 'SENSITIVE_DATA',
    })
  }
})

it('A11 A20: copying a working directory never carries a live approval or handoff', async () => {
  const { ws, create, replace, act, human, formal, run } = workspace()
  await create()
  await replace()
  const { taskId } = await human('task_create', {
    mode: 'read-only',
    diagrams: [{ path, revision: (await formal()).revision }],
  })
  await act('approve')
  const { cpSync } = await import('node:fs')
  const dest = fixture({ [path]: base })
  cpSync(ws.archRoot, dest.ws.archRoot, { recursive: true })
  const other = new Engine(dest.ws, { writer: true })
  cpSync(ws.tasks, dest.ws.tasks, { recursive: true })
  try {
    expect(await other.run('get_status', {}, person)).toMatchObject({ recoveryRequired: true, items: [] })
    expect(await other.run('get_diagram', { path }, agent)).toMatchObject({ body: base })
    await expect(other.run('task_check', { taskId }, agent)).rejects.toMatchObject({ code: 'TASK_STALE' })
    expect(await run('get_status')).toMatchObject({ recoveryRequired: false })
  } finally {
    await other.dispose()
  }
})

it('A36: an unknown reviewer confirmation is scoped to the report and the exact participants', async () => {
  const { create, change, replace, act, versions, status, ws } = workspace()
  await create({ governance: 'strict', documentationOnly: 'update docs only' })
  await replace()
  const s = await status()
  const { report } = await change(
    'evidence_submit',
    {
      ...(await versions()),
      stage: 'design',
      implIds: [],
      verdict: 'passed',
      reviewerId: 'cli',
      summary: 'ok',
      targetDigest: s.targetDigest,
      sourceSnapshotId: s.strict.input.sourceSnapshotId,
    },
    { channel: 'cli', human: false, sessionTag: 'my-tag' },
  )
  await act('confirm-review', { reportId: report.id })
  expect((await status()).available).toContain('approve')
  const file = join(ws.archRoot, '.evolve/alpha/.evidence/records.json')
  const data = JSON.parse(readFileSync(file, 'utf8'))
  data.reports[0].summary = 'revised'
  put(file, JSON.stringify(data))
  expect((await status()).available).not.toContain('approve')
  await act('confirm-review', { reportId: report.id })
  expect((await status()).available).toContain('approve')
  data.reports[0].identity = { host: 'local', hostSessionId: 'contributor' }
  put(file, JSON.stringify(data))
  await expect(act('confirm-review', { reportId: report.id })).rejects.toMatchObject({
    code: 'INVALID_REVIEW',
  })
  await expect(act('approve')).rejects.toMatchObject({ code: 'BLOCKED' })
})

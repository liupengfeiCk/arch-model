import { expect, it } from 'vitest'
import { readFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { base, next, path, workspace } from './scenario.ts'
import { put } from './fixtures.ts'

const other = 'battle/other.mmd'
const meta = { title: 'Revised', scope: ['battle'] }
async function thread(w: ReturnType<typeof workspace>) {
  const d = await w.formal()
  return {
    path,
    expectedRevision: d.revision,
    reviewId: d.reviews[0].id,
    expectedThreadDigest: d.reviews[0].threadDigest,
  }
}
it('C05: losing a file cannot erase an outstanding failure or its evidence', async () => {
  const w = workspace()
  put(join(w.ws.archRoot, other), base)
  await w.create({ deletedDiagrams: [path] })
  const { authorizationId } = await w.act('approve')
  const { reviewId } = await w.change('review_add', {
    path,
    kind: 'drift',
    testFailure: true,
    message: 'failed',
    expectedRevision: (await w.formal()).revision,
  })
  unlinkSync(join(w.ws.archRoot, path))
  expect((await w.status()).blockers).toContain('failed-test')
  await expect(w.act('accept-change', { path, reason: 'external delete' })).rejects.toMatchObject({
    code: 'OPEN_REVIEWS',
  })
  await expect(w.act('archive')).rejects.toMatchObject({ code: 'BLOCKED' })
  // Recreating just the body is not a successful rerun or explicit resolution.
  put(join(w.ws.archRoot, path), base)
  await expect(
    w.human('diagram_delete', {
      ...(await w.versions()),
      authorizationId,
      path,
      expectedRevision: (await w.formal()).revision,
    }),
  ).rejects.toMatchObject({ code: 'OPEN_REVIEWS' })
  unlinkSync(join(w.ws.archRoot, path))
  await w.act('restore-missing', { path })
  expect((await w.formal()).reviews[0].id).toBe(reviewId)
  await w.change('review_reply', { ...(await thread(w)), message: 'passed' })
  await w.change('review_resolve', { ...(await thread(w)), rerunPassed: true })
  await w.human('diagram_delete', {
    ...(await w.versions()),
    authorizationId,
    path,
    expectedRevision: (await w.formal()).revision,
  })
  const archive = await w.act('archive')
  expect(readFileSync(join(w.ws.archives, 'alpha-' + archive.archiveId, 'archive.json'), 'utf8')).toContain(
    reviewId,
  )
})
it('C05: an authorized external deletion without blockers can be accepted directly', async () => {
  const w = workspace()
  await w.create({ deletedDiagrams: [path], emptyTarget: true })
  await w.act('approve')
  unlinkSync(join(w.ws.archRoot, path))
  expect((await w.status()).available).toContain('accept-change')
  await w.act('accept-change', { path, reason: 'verified external removal' })
  expect((await w.status()).phase).toBe('Reviewing')
  expect((await w.act('archive')).terminal).toBe('Archived')
})
it('C06: title edits preserve pending and decided entries; only explicit human withdrawal removes them', async () => {
  const w = workspace()
  const d = { id: 'rule', diagram: path, rule: 'keep order', targets: ['A'], verdict: 'pending' }
  await w.create({ edgeDecisions: [d] })
  await w.replace()
  const edit = async (extra = {}) =>
    w.change('proposal_write', { ...(await w.versions()), meta: { ...meta, ...extra } })
  await edit()
  expect((await w.status()).blockers).toContain('decision-required')
  await expect(edit({ edgeDecisions: [] })).rejects.toMatchObject({ code: 'DECISION_REQUIRED' })
  await w.human('proposal_decide', {
    ...(await w.versions()),
    decisionId: d.id,
    verdict: 'keep',
    reason: 'confirmed',
  })
  await edit()
  expect((await w.status()).meta.edgeDecisions[0].verdict).toBe('keep')
  await expect(edit({ edgeDecisions: [d] })).rejects.toMatchObject({ code: 'DECISION_REQUIRED' })
  await w.human('proposal_decide', {
    ...(await w.versions()),
    decisionId: d.id,
    verdict: 'remove',
    reason: 'superseded',
  })
  expect((await w.status()).meta.edgeDecisions).toEqual([])
})
async function decide(
  w: ReturnType<typeof workspace>,
  decisionId: string,
  verdict: 'discuss' | 'keep' | 'cut',
) {
  await w.human('proposal_decide', { ...(await w.versions()), decisionId, verdict, reason: 'verified' })
}
it('R2-01: a pruned node can be located before a decision, but only cut permits approval', async () => {
  const w = workspace()
  put(join(w.ws.archRoot, path), 'flowchart LR\nLegacy[Legacy] --> B[Beta]')
  // Legacy exists only in the baseline, A only in the target.
  const decision = { id: 'legacy', diagram: path, rule: 'legacy rule', targets: ['Legacy', 'A'] }
  await w.create({ edgeDecisions: [decision] })
  await w.replace()
  const check = () => w.run('proposal_check', { proposalId: w.proposalId })
  for (const verdict of ['pending', 'discuss']) {
    if (verdict === 'discuss') await decide(w, decision.id, verdict)
    expect(await check()).toMatchObject({ passed: true, blockers: ['decision-required'] })
    await expect(w.act('approve')).rejects.toMatchObject({ code: 'BLOCKED' })
  }
  await decide(w, decision.id, 'keep')
  expect(await check()).toMatchObject({ passed: false, target: { failures: [{ stage: 'decision' }] } })
  await expect(w.act('approve')).rejects.toMatchObject({ code: 'BLOCKED' })
  await decide(w, decision.id, 'cut')
  expect(await check()).toMatchObject({ passed: true, blockers: [] })
  await expect(
    w.change('proposal_write', { ...(await w.versions()), meta: { ...meta, edgeDecisions: [] } }),
  ).rejects.toMatchObject({ code: 'DECISION_REQUIRED' })
  const { authorizationId } = await w.act('approve')
  await w.implement(authorizationId)
  expect(await check()).toMatchObject({ passed: true, readyForArchive: true })
  expect((await w.status()).meta.edgeDecisions).toEqual([
    expect.objectContaining({ ...decision, verdict: 'cut', reason: 'verified' }),
  ])
  expect((await w.act('archive')).terminal).toBe('Archived')
})
it('R2-01: a cut can reference a whole deleted diagram and its original nodes after implementation', async () => {
  const w = workspace()
  await w.create({
    edgeDecisions: [
      { id: 'whole', diagram: path, rule: 'remove the diagram' },
      { id: 'nodes', diagram: path, rule: 'remove both steps', targets: ['A', 'B'] },
    ],
  })
  for (const id of ['whole', 'nodes']) await decide(w, id, 'cut')
  await w.change('proposal_write', {
    ...(await w.versions()),
    meta: { ...meta, deletedDiagrams: [path], emptyTarget: true },
  })
  const check = () => w.run('proposal_check', { proposalId: w.proposalId })
  expect(await check()).toMatchObject({ passed: true, emptyDeletion: true, target: { failures: [] } })
  const { authorizationId } = await w.act('approve')
  await w.human('diagram_delete', {
    ...(await w.versions()),
    authorizationId,
    path,
    expectedRevision: (await w.formal()).revision,
  })
  expect(await check()).toMatchObject({ passed: true, readyForArchive: true })
  expect((await w.status()).meta.edgeDecisions).toMatchObject([
    { id: 'whole', verdict: 'cut' },
    { id: 'nodes', verdict: 'cut' },
  ])
  expect((await w.act('archive')).terminal).toBe('Archived')
})
it('R2-01: a cut still rejects missing diagrams and misspelled anchors', async () => {
  const w = workspace()
  await w.create({
    edgeDecisions: [
      { id: 'typo', diagram: path, rule: 'bad anchor', targets: ['A', 'Typo'] },
      { id: 'missing', diagram: other, rule: 'missing diagram' },
    ],
  })
  await w.replace()
  for (const id of ['typo', 'missing']) await decide(w, id, 'cut')
  expect((await w.status()).targetCheck.failures).toMatchObject([
    { stage: 'decision', path },
    { stage: 'decision', path: other },
  ])
  await expect(w.act('approve')).rejects.toMatchObject({ code: 'BLOCKED' })
})
it('C07: restrict changes to actual task paths including nested changes', async () => {
  const w = workspace()
  put(join(w.ws.archRoot, other), base)
  await w.create()
  const { taskId } = await w.human('task_create', {
    ...(await w.versions()),
    mode: 'design',
    diagrams: [{ path, revision: (await w.candidate()).revision }],
  })
  for (const extra of [
    { deletedDiagrams: [other] },
    { edgeDecisions: [{ id: 'other', diagram: other, rule: 'new' }] },
    { sourceScope: { write: ['.'] } },
  ]) {
    await expect(
      w.change('proposal_write', { ...(await w.versions()), taskId, meta: { ...meta, ...extra } }),
    ).rejects.toMatchObject({ code: 'TASK_SCOPE' })
  }
  expect((await w.status()).meta.deletedDiagrams).toEqual([])
  await w.change('proposal_write', { ...(await w.versions()), taskId, meta })
  expect((await w.run('task_check', { taskId })).taskId).toBe(taskId)
})
it('C13: reopening a failed test requires a newer reply', async () => {
  const w = workspace()
  await w.change('review_add', {
    path,
    kind: 'drift',
    testFailure: true,
    message: 'failed',
    expectedRevision: (await w.formal()).revision,
  })
  const reply = async () => w.change('review_reply', { ...(await thread(w)), message: 'passed' })
  const close = async () => w.change('review_resolve', { ...(await thread(w)), rerunPassed: true })
  await reply()
  await close()
  await w.human('review_reopen', await thread(w))
  await expect(close()).rejects.toMatchObject({ code: 'TEST_FAILED' })
  await reply()
  await close()
  expect((await w.formal()).reviews[0].status).toBe('resolved')
})
it('C14: restoring inheritance never strands an open review', async () => {
  const w = workspace()
  await w.create()
  await w.change('diagram_write', {
    ...(await w.versions()),
    intent: 'candidate',
    mode: 'create',
    path: other,
    expectedRevision: null,
    body: next,
  })
  const d = () => w.run('get_diagram', { proposalId: w.proposalId, path: other })
  await w.change('review_add', {
    ...(await w.versions()),
    path: other,
    kind: 'design',
    message: 'question',
    expectedRevision: (await d()).revision,
  })
  const inherit = async () => w.change('proposal_write', { ...(await w.versions()), inherit: [other], meta })
  await expect(inherit()).rejects.toMatchObject({ code: 'OPEN_REVIEWS' })
  const doc = await d()
  await w.change('review_resolve', {
    ...(await w.versions()),
    path: other,
    reviewId: doc.reviews[0].id,
    expectedThreadDigest: doc.reviews[0].threadDigest,
    expectedRevision: doc.revision,
  })
  await inherit()
  expect((await w.status()).blockers).not.toContain('design-discussion')
})
it('C14: rebase cannot silently strand a discussion on a removed part of the scope', async () => {
  const w = workspace()
  put(join(w.ws.archRoot, other), base)
  await w.create()
  await w.change('review_add', {
    ...(await w.versions()),
    path,
    kind: 'design',
    message: 'keep',
    expectedRevision: (await w.candidate()).revision,
  })
  const rebase = async () =>
    w.human('proposal_rebase', { ...(await w.versions()), scope: [other], choices: {} })
  await expect(rebase()).rejects.toMatchObject({ code: 'OPEN_REVIEWS' })
  const doc = await w.candidate()
  await w.change('review_resolve', {
    ...(await w.versions()),
    path,
    reviewId: doc.reviews[0].id,
    expectedThreadDigest: doc.reviews[0].threadDigest,
    expectedRevision: doc.revision,
  })
  await rebase()
  expect((await w.status()).threads).toHaveLength(0)
  expect(readFileSync(join(w.ws.archRoot, '.evolve', w.proposalId, '.lifecycle.json'), 'utf8')).toContain(
    doc.reviews[0].id,
  )
})
it('C15: an external edit does not become implementation progress before authorization', async () => {
  const w = workspace()
  await w.create()
  await w.replace()
  await w.act('approve', { lockOnly: true })
  put(join(w.ws.archRoot, path), 'flowchart LR\nA-->Z')
  const s = await w.status()
  expect(s.available).toContain('revoke')
  expect(s.available).not.toContain('accept-change')
  await w.act('revoke')
  expect((await w.status()).phase).toBe('Draft')
})
it('C16: identical copies and external convergence require explicit reconciliation', async () => {
  const w = workspace()
  await w.create()
  await w.replace()
  put(join(w.ws.archRoot, path), next)
  await expect(w.act('approve')).rejects.toMatchObject({ code: 'BLOCKED' })
  await w.human('proposal_rebase', { ...(await w.versions()), choices: { [path]: 'keep' } })
  expect((await w.status()).blockers).toContain('identical-target')
  await w.change('proposal_write', { ...(await w.versions()), meta, inherit: [path] })
  expect((await w.status()).blockers).toContain('no-changes')
})
it('C17: a read-only dependency does not count as a remaining business diagram', async () => {
  const w = workspace()
  put(join(w.ws.archRoot, path), base + '\nclick A href "../shared/dep.mmd"\n')
  put(join(w.ws.archRoot, 'shared/dep.mmd'), base)
  await w.create({ deletedDiagrams: [path] })
  await expect(w.act('approve')).rejects.toMatchObject({ code: 'BLOCKED' })
  await w.change('proposal_write', {
    ...(await w.versions()),
    meta: { ...meta, deletedDiagrams: [path], emptyTarget: true },
  })
  const { authorizationId } = await w.act('approve')
  await w.human('diagram_delete', {
    ...(await w.versions()),
    authorizationId,
    path,
    expectedRevision: (await w.formal()).revision,
  })
  expect((await w.status()).emptyDeletion).toBe(true)
  expect((await w.act('archive')).terminal).toBe('Archived')
})
it('C19: all task modes bind the branch while approved governance remains frozen', async () => {
  const w = workspace()
  const git = (...args: string[]) => execFileSync('git', ['-C', w.project, ...args], { windowsHide: true })
  git('init', '-q', '-b', 'main')
  await w.create()
  const task = async (mode: string, authorizationId?: string) =>
    (
      await w.human('task_create', {
        ...(await w.versions()),
        mode,
        authorizationId,
        diagrams: [{ path, revision: (await w.candidate()).revision }],
      })
    ).taskId
  const design = await task('design')
  git('symbolic-ref', 'HEAD', 'refs/heads/other')
  await expect(w.run('task_check', { taskId: design })).rejects.toMatchObject({ code: 'TASK_STALE' })
  git('symbolic-ref', 'HEAD', 'refs/heads/main')
  await w.replace()
  const { authorizationId } = await w.act('approve')
  const taskId = await task('implement', authorizationId)
  put(join(w.ws.archRoot, 'config.yml'), 'governance: strict\n')
  expect((await w.run('task_check', { taskId })).governance).toBe('standard')
  await w.implement(authorizationId, { taskId })
  expect((await w.status()).phase).toBe('Reviewing')
})

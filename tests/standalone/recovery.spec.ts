import { it, expect } from 'vitest'
import { join } from 'node:path'
import { existsSync, cpSync, readFileSync } from 'node:fs'
import { person, base, path, workspace } from './scenario.ts'
import { put } from './fixtures.ts'

it.each(['proposal.yml', '.evidence/records.json', '.reviews.json', '.manifest.json', '.lifecycle.json'])(
  'C10: an unknown %s blocks edits and cannot be isolated or migrated',
  async (key) => {
    const w = workspace()
    await w.create()
    await w.replace()
    await w.create({}, 'future')
    const file = join(w.ws.archRoot, '.evolve', 'future', key)
    const original =
      key === 'proposal.yml' ? readFileSync(file, 'utf8') + '\nschemaVersion: 7\n' : '{"schemaVersion":99}'
    put(file, original)
    const state = await w.run('get_status')
    expect(state.errors[0]).toMatchObject({ blocked: true, kind: 'unknown-version' })
    await expect(w.act('approve')).rejects.toMatchObject({ code: 'RECOVERY_REQUIRED' })
    await expect(
      w.human('recovery_action', { action: 'isolate', proposalId: 'future' }),
    ).rejects.toMatchObject({ code: 'RECOVERY_UNSAFE' })
    expect(readFileSync(file, 'utf8')).toBe(original)
  },
)
it('C10: a legacy proposal with newer hidden evidence is read only', async () => {
  const w = workspace()
  const old = join(w.ws.archRoot, '.evolve/old')
  put(join(old, 'proposal.yml'), 'title: previous\nstatus: converging\n')
  put(join(old, '.evidence/records.json'), '{"schemaVersion":99}')
  const [preview] = await w.run('migration_preview', { proposalId: 'old' }, person)
  await expect(
    w.human('migration_apply', {
      proposalId: 'old',
      previewDigest: preview.previewDigest,
      scope: ['battle'],
      choices: {},
      baselineConfirmed: true,
    }),
  ).rejects.toMatchObject({ code: 'MIGRATION_UNSAFE' })
  expect(existsSync(join(old, 'proposal.yml'))).toBe(true)
})
it('C10 C11: DSH lifecycle phase survives migration even alongside malformed YAML', async () => {
  const w = workspace()
  const old = join(w.ws.archRoot, '.evolve/old')
  put(join(old, 'proposal.yml'), 'title: Historic\nstatus: approved\n')
  put(
    join(old, '.lifecycle.json'),
    JSON.stringify({ phase: 'converging', approvedFingerprint: 'historical' }),
  )
  put(join(old, path), base)
  const damaged = join(w.ws.archRoot, '.evolve/damaged/proposal.yml')
  put(damaged, 'title: [')
  const previews = await w.run('migration_preview', {}, person)
  const preview = previews.find((p: any) => p.id === 'old')
  expect(preview).toMatchObject({ kind: 'legacy', legacyStatus: 'converging' })
  expect(previews.find((p: any) => p.id === 'damaged')).toMatchObject({
    kind: 'damaged',
    reason: expect.any(String),
  })
  const { proposalId } = await w.human('migration_apply', {
    proposalId: 'old',
    previewDigest: preview.previewDigest,
    scope: ['battle'],
    choices: { [path]: 'inherit' },
    baselineConfirmed: true,
  })
  const life = JSON.parse(readFileSync(join(w.ws.archRoot, '.evolve', proposalId, '.lifecycle.json'), 'utf8'))
  expect(life.history[0]).toMatchObject({ type: 'migration', legacyStatus: 'converging' })
  expect(life.approval).toBeUndefined()
  expect(readFileSync(damaged, 'utf8')).toBe('title: [')
})
it('C11: a forked legacy reply becomes its own discussion with original provenance', async () => {
  const w = workspace()
  const old = join(w.ws.archRoot, '.evolve/old')
  const original =
    base +
    '\n%% @review id=r1 author=human kind=question status=open targets=A | root\n%% @review id=r2 author=human kind=design status=open targets=B | same\n'
  put(join(w.ws.archRoot, path), original)
  put(join(old, 'proposal.yml'), 'title: previous\nstatus: converging\n')
  put(join(old, path), original + '%% @reply to=r1 author=agent | fork\n')
  const [preview] = await w.run('migration_preview', { proposalId: 'old' }, person)
  const { proposalId } = await w.human('migration_apply', {
    proposalId: 'old',
    previewDigest: preview.previewDigest,
    scope: ['battle'],
    choices: { [path]: 'inherit' },
    baselineConfirmed: true,
  })
  const { reviews } = await w.run('get_diagram', { proposalId, path })
  expect(reviews).toHaveLength(3)
  const fork = reviews.find((r: any) => r.ownerProposalId === proposalId)
  expect(fork).toMatchObject({
    originReviewId: 'r1',
    originKey: JSON.stringify([null, path, 'r1']),
    replies: [{ message: 'fork' }],
  })
  expect(fork.id).toMatch(/^r-[a-z0-9]{8}$/)
  expect((await w.run('proposal_get', { proposalId })).phase).toBe('Draft')
})
it('C28: a damaged lifecycle can be isolated by preview, backed up intact and restored as a draft', async () => {
  const w = workspace()
  await w.create()
  await w.replace()
  await w.act('approve')
  const dir = join(w.ws.archRoot, '.evolve/alpha')
  put(join(dir, '.lifecycle.json'), '{bad')
  const isolate = (previewDigest?: string) =>
    w.human('recovery_action', { action: 'isolate', proposalId: 'alpha', previewDigest })
  const original = await isolate()
  expect(original.restorable).toBe(true)
  expect(existsSync(dir)).toBe(true)
  put(join(dir, '.history/custom.json'), '{"hint":"preserve me"}')
  await expect(isolate(original.previewDigest)).rejects.toMatchObject({ code: 'STALE_PREVIEW' })
  const { archiveId } = await isolate((await isolate()).previewDigest)
  expect((await w.run('get_status')).recoveryRequired).toBe(false)
  const { archive } = JSON.parse(
    readFileSync(join(w.ws.archives, 'alpha-' + archiveId, 'archive.json'), 'utf8'),
  )
  expect(archive.files['.lifecycle.json']).toBe('{bad')
  expect(archive.files['.history/custom.json']).toContain('preserve me')
  const restore = { action: 'restore', archiveId, proposalId: 'fixed' }
  const preview = await w.human('recovery_action', restore)
  await w.human('recovery_action', { ...restore, previewDigest: preview.previewDigest })
  expect(await w.run('proposal_progress', { proposalId: 'fixed' })).toMatchObject({
    phase: 'Draft',
    authorizationId: null,
  })
})
it('C28: explicit conflict recovery pauses remaining approvals and invalidates handoffs', async () => {
  const w = workspace()
  await w.create()
  await w.replace()
  const { authorizationId } = await w.act('approve')
  const { taskId } = await w.human('task_create', {
    ...(await w.versions()),
    authorizationId,
    mode: 'implement',
    diagrams: [{ path, revision: (await w.candidate()).revision }],
  })
  const dir = join(w.ws.archRoot, '.evolve')
  for (const id of ['beta', 'gamma']) cpSync(join(dir, 'alpha'), join(dir, id), { recursive: true })
  expect((await w.run('recovery_list', {}, person)).conflicting).toHaveLength(3)
  for (const proposalId of ['beta', 'gamma']) {
    const isolate = { proposalId, action: 'isolate' }
    const { previewDigest } = await w.human('recovery_action', isolate)
    await w.human('recovery_action', { ...isolate, previewDigest })
  }
  expect(await w.status()).toMatchObject({ phase: 'Paused', authorizationId: null })
  await expect(w.run('task_get', { taskId })).rejects.toMatchObject({ code: 'TASK_STALE' })
  await expect(w.human('recovery_action', { action: 'isolate', proposalId: 'alpha' })).rejects.toMatchObject({
    code: 'RECOVERY_UNSAFE',
  })
  expect((await w.run('get_status')).recoveryRequired).toBe(false)
})

import { expect, it } from 'vitest'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs'
import { fixture, put } from './fixtures.ts'
import { Engine } from '../../packages/core/engine.ts'
import { loadRaw } from '../../packages/core/model.ts'
import { bind, uid } from '../../packages/core/paths.ts'
import { acquire, inspectJournal, pending, recover, Transaction } from '../../packages/core/storage.ts'
const user = { channel: 'browser' as const, human: true }
const seed = { 'a.mmd': 'flowchart TD\nA-->B', 'b.mmd': 'flowchart TD\nB-->C' }
function interrupted() {
  const x = fixture(seed)
  const engine = new Engine(x.ws, { writer: true })
  const tx = new Transaction(x.ws)
  tx.set('a.mmd', 'flowchart TD\nA-->C')
  tx.set('b.mmd', 'flowchart TD\nB-->D')
  expect(() =>
    tx.commit('work', () => {
      throw Error('stop')
    }),
  ).toThrow('stop')
  return { ...x, engine }
}
it('C08: incomplete writes serve the previous snapshot and cannot certify it as current', async () => {
  const { ws, engine } = interrupted()
  try {
    expect(inspectJournal(ws).changes.map((c) => c.status)).toEqual(['applied', 'pending'])
    for (const [path, body] of Object.entries(seed)) {
      expect(await engine.run('get_diagram', { path }, user)).toMatchObject({ body })
    }
    await expect(engine.run('diagram_check', {}, user)).rejects.toMatchObject({ code: 'RECOVERY_REQUIRED' })
    const request = { action: 'rollback', archiveId: 'work', operationId: uid(), confirmed: true }
    const first = await engine.run('recovery_action', request, user)
    expect(await engine.run('recovery_action', request, user)).toEqual(first)
    expect(await engine.run('operation_get', { operationId: request.operationId }, user)).toEqual(first)
    await expect(
      engine.run('recovery_action', { ...request, action: 'continue' }, user),
    ).rejects.toMatchObject({ code: 'OPERATION_CONFLICT' })
  } finally {
    await engine.dispose()
  }
})
it('C08 C09: an interrupted removal keeps the committed candidate visible until confirmed continuation', async () => {
  const { ws } = fixture(seed)
  const engine = new Engine(ws, { writer: true })
  try {
    const proposalId = 'proposal'
    await engine.run(
      'proposal_write',
      { operationId: uid(), proposalId, proposalRevision: null, meta: { title: 'Unchanged', scope: ['.'] } },
      user,
    )
    const dir = join(ws.archRoot, '.evolve', proposalId)
    const files = loadRaw(dir)
    const tx = new Transaction(ws)
    for (const key of files.keys()) tx.set('.evolve/' + proposalId + '/' + key, null)
    expect(() =>
      tx.commit('removal', (i) => {
        if (i === files.size - 1) throw Error('interrupted')
      }),
    ).toThrow('interrupted')
    expect(existsSync(dir)).toBe(false)
    const status = await engine.run('get_status', {}, user)
    expect(status).toMatchObject({
      transactionPending: true,
      recoveryRequired: true,
      items: [{ id: proposalId, title: 'Unchanged' }],
      operations: expect.not.arrayContaining(['diagram_check']),
    })
    expect(await engine.run('proposal_progress', { proposalId }, user)).toMatchObject({
      phase: 'Draft',
      available: [],
    })
    const request = { action: 'continue', archiveId: 'removal', operationId: uid(), confirmed: true }
    const value = await engine.run('recovery_action', request, user)
    expect(await engine.run('recovery_action', request, user)).toEqual(value)
    expect(await engine.run('get_status', {}, user)).toMatchObject({ transactionPending: false, items: [] })
  } finally {
    await engine.dispose()
  }
})
it('C08: a third party edit to an already written file keeps the journal pending', () => {
  const { ws } = fixture(seed)
  const tx = new Transaction(ws)
  tx.set('a.mmd', 'new A')
  tx.set('b.mmd', 'new B')
  expect(() =>
    tx.commit('work', (i) => {
      if (!i) put(join(ws.archRoot, 'a.mmd'), 'external')
    }),
  ).toThrow(/verification/i)
  expect(inspectJournal(ws).changes.map((c) => c.status)).toEqual(['conflict', 'applied'])
  expect(() => recover(ws)).toThrow(/External/)
  expect(readFileSync(join(ws.archRoot, 'a.mmd'), 'utf8')).toBe('external')
})
it('C09: a restart during rollback cannot reverse the chosen direction', async () => {
  const { ws, engine } = interrupted()
  try {
    expect(() =>
      recover(ws, true, undefined, () => {
        throw Error('during rollback')
      }),
    ).toThrow('during rollback')
    expect(pending(ws)).toBeTruthy()
  } finally {
    await engine.dispose()
  }
  const restarted = new Engine(ws, { writer: true })
  try {
    expect(pending(ws)).toBeNull()
    for (const [path, body] of Object.entries(seed))
      expect(readFileSync(join(ws.archRoot, path), 'utf8')).toBe(body)
  } finally {
    await restarted.dispose()
  }
})
it('C27: one physical root has one writer even with distinct state directories', () => {
  const { ws, project, root } = fixture(seed)
  const other = bind(project, join(root, 'separate'))
  const close = acquire(ws)
  try {
    expect(() => acquire(other)()).toThrow(/busy/)
    const attempt = spawnSync(process.execPath, ['dist/cli.js', 'init', '--workspace', project, '--json'], {
      env: { ...process.env, ARCH_MODEL_STATE_DIR: other.state },
      encoding: 'utf8',
      windowsHide: true,
      timeout: 10000,
    })
    expect(attempt.status, attempt.stderr).toBe(3)
    expect(JSON.parse(attempt.stdout).error.code).toBe('WORKSPACE_BUSY')
  } finally {
    close()
  }
  acquire(other)()
})
it('C27: receipts cannot be read from a replaced physical workspace', async () => {
  const { ws, project, state } = fixture(seed)
  const engine = new Engine(ws, { writer: true })
  const operationId = uid()
  try {
    const path = 'a.mmd'
    const { revision } = (await engine.run('get_diagram', { path }, user)) as { revision: string }
    await engine.run(
      'review_add',
      { operationId, path, kind: 'design', expectedRevision: revision, message: 'previous' },
      user,
    )
  } finally {
    await engine.dispose()
  }
  renameSync(ws.archRoot, join(project, 'old'))
  mkdirSync(ws.archRoot)
  const current = new Engine(bind(project, state), { writer: true })
  try {
    await expect(current.run('operation_get', { operationId }, user)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })
  } finally {
    await current.dispose()
  }
})

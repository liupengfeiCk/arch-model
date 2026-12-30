import { it, expect, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { fixture, put } from './fixtures.ts'
import { bind } from '../../packages/core/paths.ts'
import { gitBinding, gitDiff, snapshot } from '../../packages/core/git.ts'

function repo() {
  const { root, project, state } = fixture()
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      [
        '-C',
        project,
        '-c',
        'user.name=Arch Model Test',
        '-c',
        'user.email=test@example.invalid',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.autocrlf=false',
        ...args,
      ],
      { windowsHide: true, encoding: 'utf8' },
    )
  git('init', '--quiet', '--initial-branch=main')
  const sub = join(project, 'apps', 'example')
  const file = (path: string, contents: string) => put(join(sub, path), contents)
  file('.arch/中文 路径.mmd', 'flowchart LR\nA-->B')
  file('.arch/b.mmd', 'flowchart LR\nX-->Y')
  file('src/tracked.txt', 'one')
  file('src/clean.ts', 'two')
  put(join(project, 'apps/elsewhere/src/other'), 'other')
  const commit = () => {
    git('add', '.')
    git('commit', '--quiet', '-m', 'test')
  }
  commit()
  file('.gitignore', 'src/tracked.txt\nsrc/ignored.bin\nsrc/coverage/\n')
  file('src/ignored.bin', 'input')
  return { ws: bind(sub, state), git, file, commit, root, project, sub, state }
}
it('A07 A29: project-relative NUL paths, staged and modified, deleted and renamed files', () => {
  const { ws, file, git, sub } = repo()
  file('.arch/中文 路径.mmd', 'flowchart LR\nA-->C')
  git('add', 'apps/example/.arch/中文 路径.mmd')
  file('.arch/中文 路径.mmd', 'flowchart LR\nB-->A')
  rmSync(join(sub, '.arch', 'b.mmd'))
  const changed = gitDiff(ws, new Map([['中文 路径.mmd', 'flowchart LR\nB-->A']]))
  expect(changed.status, changed.message).toBe('available')
  expect(changed.entries).toContainEqual(
    expect.objectContaining({ index: 'M', worktree: 'M', path: '中文 路径.mmd', fileStatus: 'modified' }),
  )
  expect(changed.entries).toContainEqual(expect.objectContaining({ path: 'b.mmd', fileStatus: 'deleted' }))
  git('restore', '--', 'apps/example/.arch/b.mmd')
  git('mv', 'apps/example/.arch/b.mmd', 'apps/example/.arch/新 文件.mmd')
  expect(gitDiff(ws, new Map([['新 文件.mmd', 'flowchart LR\nX-->Y']])).entries).toContainEqual(
    expect.objectContaining({ path: '新 文件.mmd', from: 'b.mmd' }),
  )
})
it('R-07: invalid UTF-8 in a historical diagram cannot desynchronize the next Git object', () => {
  const { ws, file, commit, sub } = repo()
  writeFileSync(join(sub, '.arch/b.mmd'), Buffer.from([0xff, 0x00, 0xc3, 0x0a]))
  commit()
  const body = 'flowchart LR\nA-->C'
  file('.arch/b.mmd', body)
  file('.arch/中文 路径.mmd', body)
  const result = gitDiff(
    ws,
    new Map([
      ['b.mmd', body],
      ['中文 路径.mmd', body],
    ]),
  )
  expect(result.status).toBe('available')
  expect(result.entries).toMatchObject([
    { path: 'b.mmd', fileStatus: 'unavailable', error: expect.stringContaining('UTF-8') },
    { path: '中文 路径.mmd', fileStatus: 'modified' },
  ])
})
it('R-07: suppress worktree-only trailer noise but preserve explicit and staged status', () => {
  const { ws, file, git } = repo()
  const path = 'b.mmd'
  const body = 'flowchart LR\nX-->Y'
  const formal = new Map([
    [path, body],
    ['中文 路径.mmd', 'flowchart LR\nA-->B'],
  ])
  file('.arch/b.mmd', body + '\n%% @review id=r1 kind=question | Is this intended?\n')
  expect(gitDiff(ws, formal).entries).toEqual([])
  expect(gitDiff(ws, formal, path).entries).toMatchObject([{ path, worktree: 'M', fileStatus: 'unchanged' }])
  git('add', 'apps/example/.arch/b.mmd')
  expect(gitDiff(ws, formal).entries).toMatchObject([{ path, index: 'M', fileStatus: 'unchanged' }])
})
it('R-07: non-Git snapshots explain linked dependencies, exclusions still allow pinned inputs', () => {
  const { ws, project } = fixture()
  put(join(project, 'src/source.ts'), 'source')
  put(join(project, 'node_modules/pinned'), 'pinned')
  symlinkSync(join(project, 'src'), join(project, 'node_modules/link'), 'junction')
  const scope = { read: ['.'], write: [], exclude: [], inputs: ['node_modules/pinned'] }
  const raw = snapshot(ws, scope)
  expect(raw.complete).toBe(false)
  expect(raw.issues[0]).toContain('sourceScope.exclude')
  const scoped = snapshot(ws, { ...scope, exclude: ['node_modules'] })
  expect(scoped.complete).toBe(true)
  expect(Object.keys(scoped.entries)).toEqual(['node_modules/pinned', 'src/source.ts'])
})
it('C23: a rename is one entry based on its original HEAD blob, even in a monorepo', () => {
  const { ws, git, file } = repo()
  const path = '新 文件.mmd',
    original = 'flowchart LR\nX-->Y'
  git('mv', 'apps/example/.arch/b.mmd', 'apps/example/.arch/' + path)
  const formal = new Map([
    [path, original],
    ['中文 路径.mmd', 'flowchart LR\nA-->B'],
  ])
  expect(gitDiff(ws, formal).entries).toMatchObject([{ path, from: 'b.mmd', fileStatus: 'renamed' }])
  const current = 'flowchart LR\nY-->X'
  file('.arch/' + path, current)
  formal.set(path, current)
  const changed = gitDiff(ws, formal, path)
  expect(changed.entries).toMatchObject([
    { path, from: 'b.mmd', fileStatus: 'renamed', base: original, current, index: 'R', worktree: 'M' },
  ])
  expect(changed.entries[0].lines).toContainEqual(expect.objectContaining({ type: 'del', text: 'X-->Y' }))
  expect(gitDiff(ws, formal).entries).toHaveLength(1)
  git('update-index', '--assume-unchanged', 'apps/example/.arch/中文 路径.mmd')
  file('.arch/中文 路径.mmd', current)
  formal.set('中文 路径.mmd', current)
  expect(gitDiff(ws, formal).entries).toContainEqual(
    expect.objectContaining({ path: '中文 路径.mmd', fileStatus: 'modified' }),
  )
})
it('A11 A20: canonical project paths isolate siblings and independent worktrees', () => {
  const { ws, git, state, root, project } = repo()
  expect(bind(project, state).projectRoot).toEqual(ws.projectRoot)
  const other = join(root, 'second checkout')
  git('worktree', 'add', '-q', '-b', 'second', other)
  const child = bind(other, state)
  expect(child.archRootId).not.toBe(ws.archRootId)
  expect(gitBinding(child)).toBe('refs/heads/second')
  expect(gitBinding(ws)).toBe('refs/heads/main')
})
it('A22 A38: hashes clean, dirty, untracked and explicitly ignored inputs, never hashes unrelated HEAD', () => {
  const { ws, file, commit } = repo()
  const scope = { read: [], write: ['src'], inputs: ['src/ignored.bin'], exclude: [] }
  const inputs = () => snapshot(ws, scope)
  const stamp = () => inputs().sourceSnapshotId
  const before = inputs()
  expect(before.complete, before.issues.join(',')).toBe(true)
  expect(Object.keys(before.entries)).toEqual(['src/clean.ts', 'src/ignored.bin', 'src/tracked.txt'])
  file('src/coverage/index', 'generated')
  file('doc.md', 'unrelated')
  commit()
  expect(stamp()).toBe(before.sourceSnapshotId)
  file('src/tracked.txt', 'changed once')
  const once = stamp()
  expect(once).not.toBe(before.sourceSnapshotId)
  file('src/tracked.txt', 'changed again')
  const twice = stamp()
  expect(once).not.toBe(twice)
  file('src/new.txt', 'untracked')
  expect(stamp()).not.toBe(twice)
  const next = stamp()
  file('src/ignored.bin', 'new input')
  expect(stamp()).not.toBe(next)
  try {
    vi.stubEnv('PATH', 'nonexistent')
    expect(inputs().complete).toBe(false)
    expect(gitDiff(ws, new Map()).status).toBe('unavailable')
  } finally {
    vi.unstubAllEnvs()
  }
})

it('A15 A29: unresolved Git index conflicts block the affected proposal even after editing the file', async () => {
  const { ws, git, file, commit } = repo()
  const { gitConflicts } = await import('../../packages/core/git.ts')
  const key = '.arch/b.mmd'
  git('checkout', '-q', '-b', 'alternative')
  file(key, 'flowchart TD\nOne-->Two\n')
  commit()
  git('checkout', '-q', 'main')
  file(key, 'flowchart TD\nOne-->Three\n')
  commit()
  expect(() => git('merge', 'alternative', '--no-edit')).toThrow()
  file(key, 'flowchart TD\nOne-->Three\n')
  expect(gitConflicts(ws, ['b.mmd'], 'alpha')).toContain(key)
  expect(gitConflicts(ws, ['unrelated.mmd'], 'alpha')).toEqual([])
  git('add', 'apps/example/.arch/b.mmd')
  expect(gitConflicts(ws, ['b.mmd'], 'alpha')).toEqual([])
})
it('A22 A38: non-Git scopes exclude products and distinguish intended and unexpected deletions', () => {
  const { project, ws } = fixture()
  const file = join(project, 'src/input.ts')
  put(file, 'initial')
  const scope = { read: [], write: ['src'], exclude: ['src/build'], inputs: ['src/build/pinned'] }
  put(join(project, 'src/build/pinned'), 'pinned')
  const initial = snapshot(ws, scope)
  expect(initial.complete).toBe(true)
  put(join(project, 'src/build/cache'), 'generated')
  expect(snapshot(ws, scope).sourceSnapshotId).toBe(initial.sourceSnapshotId)
  rmSync(file)
  const previous = Object.keys(initial.entries)
  expect(snapshot(ws, scope, previous).complete).toBe(false)
  const intended = snapshot(ws, scope, previous, ['src/input.ts'])
  expect(intended.complete).toBe(true)
  expect(intended.entries['src/input.ts']).toBeNull()
  expect(intended.sourceSnapshotId).not.toBe(initial.sourceSnapshotId)
})

import { dirname, join, relative, resolve } from 'node:path'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { ensure, Problem, type ProposalMeta } from '../contracts/index.ts'
import { digest, inScope, message, probe, safeJoin, sha, slash, sourcePath, type Workspace } from './paths.ts'
import { diff, parseDiagram } from './diagrams.ts'

function repository(project: string) {
  for (let dir = project; ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir
    if (dirname(dir) === dir) return null
  }
}
function gitBytes(ws: Workspace, args: string[], allowMissing = false, input?: string) {
  const { error, status, stdout, stderr } = spawnSync(
    'git',
    ['-C', ws.projectRoot, '--no-optional-locks', ...args],
    {
      input,
      windowsHide: true,
      timeout: 12000,
      maxBuffer: 32 * 1024 * 1024,
      env: {
        ...process.env,
        GIT_DIR: undefined,
        GIT_WORK_TREE: undefined,
        GIT_INDEX_FILE: undefined,
        GIT_TERMINAL_PROMPT: '0',
      },
    },
  )
  if (allowMissing && status === 1) return Buffer.alloc(0)
  if (error || status !== 0)
    throw new Problem(
      'GIT_UNAVAILABLE',
      error?.message || stderr?.toString('utf8') || 'Git command failed',
      503,
    )
  return stdout
}
function git(ws: Workspace, args: string[], allowMissing = false) {
  return gitBytes(ws, args, allowMissing).toString('utf8')
}
export function head(ws: Workspace) {
  return repository(ws.projectRoot)
    ? git(ws, ['rev-parse', '--verify', '--quiet', 'HEAD'], true).trim() || null
    : null
}
export function gitBinding(ws: Workspace) {
  if (!repository(ws.projectRoot)) return null
  return git(ws, ['symbolic-ref', '--quiet', 'HEAD'], true).trim() || 'detached:' + head(ws)
}
export function gitWatchFiles(ws: Workspace) {
  if (repository(ws.projectRoot)) {
    try {
      // Resolve the worktree's own metadata, including linked worktrees.
      const names = ['HEAD', 'index', 'logs/HEAD', 'refs/heads']
      const [head, index, log, branches] = git(ws, [
        'rev-parse',
        ...names.flatMap((name) => ['--git-path', name]),
      ])
        .trimEnd()
        .split(/\r?\n/)
        .map((path) => resolve(ws.projectRoot, path))
      // Before the first commit even the logs directory can be missing.
      return existsSync(log) ? [head, index, log] : [head, index, log, branches]
    } catch {}
  }
  return []
}
export function gitConflicts(ws: Workspace, paths: string[], proposalId: string) {
  if (!repository(ws.projectRoot)) return []
  const known = new Set(paths.map((p) => '.arch/' + p))
  return git(ws, ['ls-files', '--unmerged', '-z', '--', '.arch'])
    .split('\0')
    .map((entry) => entry.slice(entry.indexOf('\t') + 1))
    .filter((key) => known.has(key) || key.startsWith('.arch/.evolve/' + proposalId + '/'))
}
type Status = { index: string; worktree: string; from?: string; conflict: boolean }
function gitStatus(ws: Workspace) {
  const root = repository(ws.projectRoot)
  const status = new Map<string, Status>()
  if (!root) return status
  const prefix = slash(relative(root, ws.projectRoot))
  const local = (path: string) =>
    !prefix ? path : path.startsWith(prefix + '/') ? path.slice(prefix.length + 1) : null
  const parts = git(ws, ['status', '--porcelain=v2', '-z', '--untracked-files=all', '--', '.']).split('\0')
  for (let i = 0; i < parts.length; i++) {
    const s = parts[i],
      type = s[0]
    if (!type) continue
    const count = type === '1' ? 8 : type === '2' ? 9 : type === 'u' ? 10 : 1
    const path = local(s.split(' ').slice(count).join(' '))
    const from = type === '2' ? local(parts[++i]) : null
    if (path)
      status.set(path, {
        index: type === '?' ? '.' : s[2],
        worktree: type === '?' ? '?' : s[3],
        conflict: type === 'u',
        from: from ?? undefined,
      })
  }
  return status
}
// Resolve the pinned objects in one Git process, including paths that
// status omits (e.g. assume-unchanged). The batch protocol uses byte sizes.
function readBlobs(ws: Workspace, objects: Set<string>) {
  const output = new Map<string, string>()
  if (!objects.size) return output
  const bytes = gitBytes(ws, ['cat-file', '--batch'], false, [...objects].join('\n') + '\n')
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let pos = 0
  for (const oid of objects) {
    const newline = bytes.indexOf(10, pos)
    const [id, type, size] = bytes.toString('ascii', pos, newline).split(' ')
    const end = newline + 1 + Number(size)
    ensure(
      newline >= pos && id === oid && type === 'blob' && bytes[end] === 10,
      'GIT_UNAVAILABLE',
      'Invalid Git object response',
      503,
    )
    let raw: string
    try {
      raw = decoder.decode(bytes.subarray(newline + 1, end))
    } catch {
      // Preserve the next frame. A tracked but unreadable blob is not an added file.
      pos = end + 1
      continue
    }
    output.set(oid, parseDiagram(raw).body)
    pos = end + 1
  }
  return output
}
export function gitDiff(ws: Workspace, formal: Map<string, string>, only?: string) {
  try {
    if (!repository(ws.projectRoot)) return { status: 'no-repository', entries: [] }
    const commit = head(ws)
    const status = gitStatus(ws)
    const tracked = new Map<string, string>()
    if (commit)
      for (const item of git(ws, ['ls-tree', '-rz', commit, '--', '.arch']).split('\0')) {
        const match = /^100\d+ blob ([0-9a-f]+)\t\.arch\/(?!\.)(.+\.mmd)$/.exec(item)
        if (match) tracked.set(match[2], match[1])
      }
    const renames = new Map<string, string>()
    for (const [key, record] of status) {
      if (
        !key.startsWith('.arch/') ||
        !record.from?.startsWith('.arch/') ||
        (record.index !== 'R' && record.worktree !== 'R')
      )
        continue
      const from = record.from.slice(6),
        path = key.slice(6)
      if (tracked.has(from) && formal.has(path)) renames.set(path, from)
    }
    const moved = new Map([...renames].map(([path, from]) => [from, path]))
    const paths = only
      ? [formal.has(only) ? only : (moved.get(only) ?? only)]
      : [...new Set([...tracked.keys(), ...formal.keys()])]
          .filter((p) => !moved.has(p) || formal.has(p))
          .sort()
    const object = (path: string) => tracked.get(renames.get(path) ?? path)
    const blobs = readBlobs(ws, new Set(paths.flatMap((path) => object(path) ?? [])))
    const entries = []
    for (const path of paths) {
      const record = status.get('.arch/' + path)
      const from = renames.get(path)
      const oid = object(path)
      if (oid && !blobs.has(oid)) {
        entries.push({
          path,
          ...record,
          from,
          fileStatus: 'unavailable',
          error: 'HEAD diagram is not valid UTF-8: ' + (from ?? path),
          lines: [],
        })
        continue
      }
      const base = blobs.get(oid ?? '') ?? null
      const current = formal.get(path) ?? null
      if (
        !only &&
        !from &&
        !record?.conflict &&
        base === current &&
        (!record || (record.index === '.' && record.worktree === 'M'))
      )
        continue
      const change = diff(base, current, commit || 'no HEAD')
      entries.push({
        path,
        ...record,
        from,
        ...change,
        fileStatus: from ? 'renamed' : change.fileStatus,
        ...(only ? { base, current } : { lines: undefined }),
      })
    }
    ensure(head(ws) === commit, 'GIT_CHANGED', 'HEAD changed during comparison', 409)
    return { status: commit ? 'available' : 'unborn', head: commit, entries }
  } catch (e) {
    return { status: 'unavailable', message: message(e), entries: [] }
  }
}
export type Snapshot = {
  sourceSnapshotId: string
  head: string | null
  entries: Record<string, string | null>
  complete: boolean
  issues: string[]
}
export function snapshot(
  ws: Workspace,
  scope: ProposalMeta['sourceScope'],
  previous: string[] = [],
  plannedDeletes: string[] = [],
): Snapshot {
  const issues: string[] = []
  const entries: Record<string, string | null> = Object.create(null)
  let commit: string | null = null
  try {
    const roots = [...scope.read, ...scope.write]
    const inputs = new Set(scope.inputs)
    const names = new Set([...scope.inputs, ...previous])
    const selected = (path: string) => inScope(path, roots) && !inScope(path, scope.exclude)
    for (const path of [...roots, ...scope.exclude, ...scope.inputs]) if (path !== '.') sourcePath(path)
    if (repository(ws.projectRoot)) {
      commit = head(ws)
      const status = gitStatus(ws)
      for (const path of git(ws, [
        'ls-files',
        '-z',
        '--cached',
        '--others',
        '--exclude-standard',
        '--',
        '.',
      ]).split('\0')) {
        if (!path || /^(?:\.arch|\.git)(?:\/|$)/.test(path) || !selected(path)) continue
        names.add(path)
      }
      for (const [key, s] of status) {
        if (s.conflict && (names.has(key) || selected(key))) issues.push('Git conflict: ' + key)
      }
    } else {
      const visit = (path: string) => {
        if (path !== '.' && inScope(path, scope.exclude)) return
        const file = path === '.' ? ws.projectRoot : safeJoin(ws.projectRoot, sourcePath(path))
        if (!probe(file)?.isDirectory()) {
          names.add(path)
          return
        }
        for (const item of readdirSync(file)) {
          if (item === '.git' || item === '.arch') continue
          visit(path === '.' ? item : path + '/' + item)
        }
      }
      roots.forEach(visit)
    }
    for (const name of [...names].sort()) {
      if (!inputs.has(name) && !selected(name)) continue
      const file = safeJoin(ws.projectRoot, sourcePath(name))
      const stat = probe(file)
      if (!stat) {
        if (!plannedDeletes.includes(name)) issues.push('Missing input: ' + name)
        entries[name] = null
      } else {
        ensure(
          stat.isFile() && stat.size <= 64 * 1024 * 1024,
          'INVALID_INPUT',
          'Non-regular or oversized input: ' + name,
        )
        entries[name] = sha(readFileSync(file))
        const next = probe(file)
        if (stat.size !== next?.size || stat.mtimeMs !== next.mtimeMs || stat.ino !== next.ino)
          issues.push('Input changed: ' + name)
      }
    }
  } catch (error) {
    issues.push(
      message(error) +
        (error instanceof Problem && error.code === 'UNSAFE_LINK' && !repository(ws.projectRoot)
          ? ' (narrow sourceScope or exclude generated directories with sourceScope.exclude)'
          : ''),
    )
  }
  return {
    head: commit,
    sourceSnapshotId: digest({ scope, entries }),
    entries,
    issues,
    complete: !issues.length,
  }
}
export function inputChanges(a: Snapshot, b: Snapshot) {
  return [...new Set([...Object.keys(a.entries), ...Object.keys(b.entries)])].filter(
    (p) => a.entries[p] !== b.entries[p],
  )
}

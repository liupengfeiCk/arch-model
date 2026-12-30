import { createHash, randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { lstatSync, mkdirSync, readFileSync, realpathSync, readdirSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { ensure, id } from '../contracts/index.ts'

export const uid = () => randomUUID()
export const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
export const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'
export const stable = (value: unknown) =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  )
export const digest = (value: unknown) => sha(stable(value))
export const slash = (path: string) => path.split(sep).join('/')
export const inScope = (path: string, scope: string[]) =>
  scope.some((p) => p === '.' || p === path || path.startsWith(p + '/'))
export const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
export function validPath(path: string, internal = false) {
  ensure(
    typeof path === 'string' &&
      path !== '' &&
      path.length <= 1024 &&
      !/[\\:*?"<>|\x00-\x1f]/.test(path) &&
      path
        .split('/')
        .every(
          (segment) =>
            segment.length > 0 &&
            segment.length <= 255 &&
            !/[. ]$/.test(segment) &&
            (internal || !segment.startsWith('.')) &&
            !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(segment),
        ),
    'INVALID_PATH',
    'Expected a safe relative path: ' + String(path),
  )
  return path
}
export function sourcePath(path: string) {
  validPath(path, true)
  ensure(
    !path.split('/').some((p) => /^\.git$|^\.arch$/i.test(p)),
    'INVALID_PATH',
    'Internal directory is not a source input',
  )
  return path
}
export function diagramPath(path: string) {
  ensure(validPath(path).endsWith('.mmd'), 'INVALID_PATH', 'Diagram must end in .mmd')
  return path
}
export function proposalId(value: string) {
  ensure(id.safeParse(value).success, 'INVALID_ID', 'Invalid proposal ID')
  return validPath(value)
}
export function probe(path: string) {
  try {
    return lstatSync(path)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return
    throw e
  }
}
export function safeJoin(root: string, key: string) {
  validPath(key, true)
  ensure(!probe(root)?.isSymbolicLink(), 'UNSAFE_LINK', 'Linked root refused: ' + root, 403)
  let path = root
  for (const segment of key.split('/')) {
    path = join(path, segment)
    const stat = probe(path)
    ensure(!stat?.isSymbolicLink(), 'UNSAFE_LINK', 'Symbolic link or junction refused: ' + key, 403)
    if (stat && process.platform === 'win32') {
      ensure(
        realpathSync.native(path).toLowerCase() === path.toLowerCase(),
        'UNSAFE_PATH',
        'Path alias refused: ' + key,
        403,
      )
    }
  }
  return path
}
export function readBytes(path: string, max = 2 * 1024 * 1024) {
  const stat = probe(path)
  if (!stat) return null
  ensure(
    stat.isFile() && stat.size <= max,
    'INVALID_FILE',
    'File is not regular or exceeds size limit: ' + path,
    422,
  )
  return readFileSync(path)
}
export function read(path: string, max?: number) {
  const bytes = readBytes(path, max)
  return bytes === null ? null : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
}
export function files(
  root: string,
  {
    hidden = false,
    source = false,
    onError,
  }: { hidden?: boolean; source?: boolean; onError?: (path: string, error: unknown) => void } = {},
) {
  const out: string[] = []
  if (!probe(root)) return out
  const visit = (prefix: string, dir: string) => {
    ensure(!probe(dir)?.isSymbolicLink(), 'UNSAFE_LINK', 'Linked directory refused: ' + dir, 403)
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!hidden && entry.name.startsWith('.')) continue
      if (source && ['.git', '.arch'].includes(entry.name)) continue
      const key = prefix + entry.name
      try {
        ensure(!entry.isSymbolicLink(), 'UNSAFE_LINK', 'Linked input refused: ' + key, 403)
        validPath(key, true)
        if (entry.isDirectory()) visit(key + '/', join(dir, entry.name))
        else if (entry.isFile()) out.push(key)
      } catch (e) {
        if (!onError) throw e
        onError(key, e)
      }
    }
  }
  visit('', root)
  return out.sort()
}
export function stateDirectory() {
  if (process.env.ARCH_MODEL_STATE_DIR) return resolve(process.env.ARCH_MODEL_STATE_DIR)
  if (process.platform === 'win32')
    return join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'arch-model')
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'arch-model')
  return join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'arch-model')
}
export function privateDir(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const stat = lstatSync(dir)
  ensure(stat.isDirectory() && !stat.isSymbolicLink(), 'STATE_UNSAFE', 'Invalid state directory', 403)
  if (process.platform !== 'win32')
    ensure(
      (stat.mode & 0o077) === 0 && stat.uid === process.getuid?.(),
      'STATE_UNSAFE',
      'Require user-owned state directory with mode 0700: ' + dir,
      403,
    )
}
const fingerprint = (root: string) => {
  const info = statSync(root, { bigint: true })
  return [info.dev, info.ino, info.birthtimeNs].join(':')
}
function canonical(path: string): string {
  if (probe(path)) return realpathSync.native(path)
  const parent = dirname(path)
  ensure(path !== parent, 'INVALID_PATH', 'Invalid drive root')
  return join(canonical(parent), relative(parent, path))
}
export function bind(workspace: string, state = stateDirectory()) {
  state = canonical(resolve(state))
  const root = realpathSync.native(resolve(workspace))
  ensure(statSync(root).isDirectory(), 'WORKSPACE_INVALID', 'Workspace must be a directory')
  let dirs = [root]
  let found: string[] = []
  while (dirs.length && !found.length) {
    for (const dir of dirs) {
      const file = join(dir, '.arch')
      const stat = probe(file)
      if (stat) {
        ensure(
          stat.isDirectory() && !stat.isSymbolicLink(),
          'ROOT_INVALID',
          'Invalid .arch directory: ' + file,
        )
        found.push(file)
      }
    }
    if (!found.length)
      dirs = dirs.flatMap((dir) =>
        readdirSync(dir, { withFileTypes: true })
          .filter(
            (e) =>
              e.isDirectory() &&
              !e.isSymbolicLink() &&
              !e.name.startsWith('.') &&
              !['node_modules', 'dist', 'build', 'coverage', 'target', 'vendor'].includes(e.name),
          )
          .map((e) => join(dir, e.name))
          .filter((p) => resolve(p) !== resolve(state)),
      )
  }
  ensure(found.length < 2, 'ROOT_AMBIGUOUS', 'Select one workspace using --workspace', 409, found)
  const archRoot = found.length ? realpathSync.native(found[0]) : join(root, '.arch')
  const projectRoot = dirname(archRoot)
  const relativeState = relative(projectRoot, state)
  ensure(
    isAbsolute(relativeState) || relativeState === '..' || relativeState.startsWith('..' + sep),
    'STATE_UNSAFE',
    'Choose a private user state directory outside the project',
    403,
  )
  const archRootId = sha(process.platform === 'win32' ? archRoot.toLowerCase() : archRoot)
  const runtime = join(state, 'runtime', archRootId)
  const folders = {
    runtime,
    archives: join(state, 'archives', archRootId),
    tasks: join(state, 'tasks', archRootId),
  }
  let stamp = found.length ? fingerprint(archRoot) : null
  function verify() {
    const stat = probe(archRoot)
    for (const name of ['runtime', 'archives', 'tasks']) {
      safeJoin(state, name + '/' + archRootId)
    }
    ensure(
      probe(projectRoot)?.isDirectory() &&
        realpathSync.native(projectRoot) === projectRoot &&
        (stamp === null
          ? !stat
          : stat?.isDirectory() &&
            !stat.isSymbolicLink() &&
            fingerprint(archRoot) === stamp &&
            realpathSync.native(archRoot) === archRoot),
      'ROOT_CHANGED',
      'Model root changed. Reopen and verify the workspace.',
      409,
    )
  }
  function init() {
    verify()
    if (stamp === null) {
      mkdirSync(archRoot)
      stamp = fingerprint(archRoot)
      verify()
    }
  }
  return {
    archRoot,
    projectRoot,
    archRootId,
    state,
    ...folders,
    verify,
    init,
    get rootInstance() {
      return digest([archRootId, stamp])
    },
    get exists() {
      return stamp !== null
    },
  }
}
export type Workspace = ReturnType<typeof bind>

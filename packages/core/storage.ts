import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { Problem, ensure, id } from '../contracts/index.ts'
import {
  diagramPath,
  digest,
  json,
  message,
  proposalId,
  privateDir,
  read,
  safeJoin,
  uid,
  type Workspace,
} from './paths.ts'

type FFI = typeof import('koffi')
function nativeLocks() {
  try {
    return createRequire(import.meta.url)('koffi') as FFI
  } catch (e) {
    throw new Problem(
      'LOCK_UNAVAILABLE',
      'Install optional native dependency koffi for this platform. Offline checks remain available. ' +
        message(e),
      503,
    )
  }
}

function lockError(busy: boolean, operation: string, code: number) {
  return busy
    ? new Problem('WORKSPACE_BUSY', 'Workspace writer busy', 409)
    : new Problem(
        'LOCK_UNAVAILABLE',
        operation + ' failed (' + code + '). Check permissions and filesystem lock support.',
        503,
      )
}

export function flock(ffi: FFI, path: string, directory = false) {
  const lock = ffi.load(null).func('int flock(int, int)')
  const fd = openSync(path, directory ? 'r' : 'a+', 0o600)
  try {
    if (lock(fd, 2 | 4) !== 0) {
      const error = ffi.errno()
      throw lockError(error === ffi.os.errno.EWOULDBLOCK || error === ffi.os.errno.EAGAIN, 'flock', error)
    }
    return () => closeSync(fd)
  } catch (e) {
    closeSync(fd)
    throw e
  }
}

function fileLock(ffi: FFI, path: string) {
  if (process.platform !== 'win32') return flock(ffi, path)
  const kernel = ffi.load('kernel32.dll')
  const open = kernel.func(
    'intptr_t __stdcall CreateFileW(str16,uint32,uint32,void *,uint32,uint32,intptr_t)',
  )
  const lock = kernel.func('int __stdcall LockFileEx(intptr_t,uint32,uint32,uint32,uint32,void *)')
  const close = kernel.func('int __stdcall CloseHandle(intptr_t)')
  const lastError = kernel.func('uint32 __stdcall GetLastError()')
  // Share read/write, no inheritance, OPEN_ALWAYS. Only a conflicting byte lock is busy.
  const handle = open(path, 0xc0000000, 3, null, 4, 128, 0)
  if (Number(handle) === -1) throw lockError(false, 'CreateFileW', lastError())
  try {
    if (!lock(handle, 3, 0, 1, 0, Buffer.alloc(32))) {
      const code = lastError()
      throw lockError(code === 33, 'LockFileEx', code)
    }
    return () => {
      close(handle)
    }
  } catch (e) {
    close(handle)
    throw e
  }
}

// Also serialize alternate state directories. Windows mutexes are recursive
// on one thread, so guard re-entry even when the two writer.lock files differ.
const heldRoots = new Set<string>()
function rootLock(ws: Workspace, ffi: FFI) {
  if (process.platform !== 'win32') return flock(ffi, ws.projectRoot, true)
  const id = ws.archRootId
  ensure(!heldRoots.has(id), 'WORKSPACE_BUSY', 'Workspace writer busy', 409)
  const kernel = ffi.load('kernel32.dll')
  const open = kernel.func('intptr_t __stdcall CreateMutexW(void *, int, str16)')
  const wait = kernel.func('uint32 __stdcall WaitForSingleObject(intptr_t, uint32)')
  const release = kernel.func('int __stdcall ReleaseMutex(intptr_t)')
  const close = kernel.func('int __stdcall CloseHandle(intptr_t)')
  const lastError = kernel.func('uint32 __stdcall GetLastError()')
  const handle = open(null, 0, 'Global\\ArchModel-Writer-' + id)
  if (!Number(handle)) throw lockError(false, 'CreateMutexW', lastError())
  const result = wait(handle, 0)
  // WAIT_ABANDONED transfers ownership. Engine checks the WAL before publishing.
  if (result !== 0 && result !== 0x80) {
    const error = lastError()
    close(handle)
    throw lockError(result === 0x102, 'WaitForSingleObject', error)
  }
  heldRoots.add(id)
  return () => {
    heldRoots.delete(id)
    release(handle)
    close(handle)
  }
}

// The launcher holds only the bootstrap lock until discovery is published.
// Each lock file remains in place. Only the OS handle establishes ownership.
export function acquire(ws: Workspace, role: 'writer' | 'bootstrap' = 'writer'): () => void {
  ws.verify()
  privateDir(ws.state)
  privateDir(ws.runtime)
  const file = safeJoin(ws.runtime, role + '.lock')
  try {
    const ffi = nativeLocks()
    const close = fileLock(ffi, file)
    let unlock: (() => void) | undefined
    try {
      if (role === 'writer') unlock = rootLock(ws, ffi)
    } catch (e) {
      close()
      throw e
    }
    let held = true
    return () => {
      if (!held) return
      held = false
      try {
        unlock?.()
      } finally {
        close()
      }
    }
  } catch (e) {
    if (e instanceof Problem) throw e
    throw new Problem(
      'LOCK_UNAVAILABLE',
      'Cannot lock workspace. Offline checks remain available. ' + message(e),
      503,
    )
  }
}

export function atomic(path: string, data: string) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const temp = join(dirname(path), '.arch-tmp-' + uid())
  const fd = openSync(temp, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, data)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(temp, path)
  } finally {
    if (existsSync(temp)) unlinkSync(temp)
  }
}
type Zone = 'archRoot' | 'archives' | 'tasks' | 'runtime'
type Change = { zone: Zone; key: string; before: string | null; after: string | null }
type Journal = {
  version: 1
  root: string
  rootInstance: string
  id: string
  changes: Change[]
  direction?: 'rollback' | 'continue'
  committed?: true
}
const journalPath = (ws: Workspace) => safeJoin(ws.runtime, 'pending.json')
export function pending(ws: Workspace): Journal | null {
  const file = journalPath(ws)
  if (!existsSync(file)) return null
  let journal: Journal
  try {
    const { checksum, ...record } = JSON.parse(read(file, 256 * 1024 * 1024)!)
    ensure(checksum === digest(record), 'RECOVERY_REQUIRED', 'Journal checksum mismatch', 409)
    journal = record
  } catch (e) {
    throw new Problem(
      'RECOVERY_REQUIRED',
      'Invalid transaction journal. Preserve the original. ' + message(e),
      409,
    )
  }
  ensure(
    journal?.version === 1 &&
      journal.root === ws.archRootId &&
      journal.rootInstance === ws.rootInstance &&
      id.safeParse(journal.id).success &&
      (!journal.direction || ['continue', 'rollback'].includes(journal.direction)) &&
      (!journal.committed || (journal.committed === true && journal.changes?.length === 0)) &&
      Array.isArray(journal.changes) &&
      journal.changes.every(
        (c) =>
          c &&
          typeof c.key === 'string' &&
          (c.before === null || typeof c.before === 'string') &&
          (c.after === null || typeof c.after === 'string'),
      ),
    'RECOVERY_REQUIRED',
    'Unrecognized recovery journal',
    409,
  )
  return journal
}
export function hasJournal(ws: Workspace) {
  try {
    return !!pending(ws)
  } catch {
    return true
  }
}
function locate(ws: Workspace, { zone, key }: Pick<Change, 'zone' | 'key'>) {
  ensure(
    ['archRoot', 'tasks', 'archives', 'runtime'].includes(zone),
    'INVALID_ZONE',
    'Invalid recovery target',
  )
  ensure(
    zone !== 'runtime' || /^operations\/[a-f0-9]{64}\.json$/.test(key),
    'INVALID_ZONE',
    'Invalid recovery key',
  )
  if (zone === 'archRoot') {
    if (key.startsWith('.evolve/')) {
      const [, name, ...segments] = key.split('/')
      proposalId(name)
      ensure(segments.length, 'INVALID_ZONE', 'Missing proposal entry')
    } else diagramPath(key)
  }
  if (zone === 'tasks') ensure(/^[a-zA-Z0-9][\w.-]*\.json$/.test(key), 'INVALID_ZONE', 'Invalid task entry')
  if (zone === 'archives')
    ensure(
      /^[a-zA-Z0-9][\w.-]*\/(?:archive|legacy)\.json$/.test(key),
      'INVALID_ZONE',
      'Invalid archive entry',
    )
  return safeJoin(ws[zone], key)
}
function actual(ws: Workspace, change: Change) {
  return read(locate(ws, change), change.zone === 'archRoot' ? 2 * 1024 * 1024 : 64 * 1024 * 1024)
}
export function inspectJournal(ws: Workspace) {
  try {
    const journal = pending(ws)
    const changes =
      journal?.changes.map((change) => {
        const value = actual(ws, change)
        return {
          zone: change.zone,
          path: change.key,
          previous: digest(change.before),
          expected: digest(change.after),
          actual: digest(value),
          status: value === change.after ? 'applied' : value === change.before ? 'pending' : 'conflict',
        }
      }) ?? []
    return { pending: journal?.id, direction: journal?.direction, changes }
  } catch (e) {
    return { recoveryError: message(e), changes: [] }
  }
}
function persist(ws: Workspace, journal: Journal) {
  const data = json({ ...journal, checksum: digest(journal) })
  ensure(Buffer.byteLength(data) <= 256 * 1024 * 1024, 'JOURNAL_LIMIT', 'Transaction too large', 413)
  atomic(journalPath(ws), data)
}
function apply(ws: Workspace, journal: Journal, afterWrite?: (index: number) => void) {
  const rollback = journal.direction === 'rollback'
  ws.verify()
  const changes = rollback ? [...journal.changes].reverse() : journal.changes
  const conflicts = changes
    .filter((c) => {
      const now = actual(ws, c)
      return now !== c.before && now !== c.after
    })
    .map((c) => c.key)
  ensure(
    !conflicts.length,
    'RECOVERY_REQUIRED',
    'External edits detected. Resolve conflicts before recovery.',
    409,
    conflicts,
  )
  const verify = (items: Change[]) => {
    ws.verify()
    for (const change of items)
      ensure(
        actual(ws, change) === (rollback ? change.before : change.after),
        'RECOVERY_REQUIRED',
        'Final verification failed: ' + change.key,
        409,
      )
  }
  // Receipts are only published after the entire business write set matches.
  const data = changes.filter((c) => c.zone !== 'runtime')
  const ordered = [...data, ...changes.filter((c) => c.zone === 'runtime')]
  for (const [index, change] of ordered.entries()) {
    if (index === data.length) verify(data)
    const path = locate(ws, change)
    const old = rollback ? change.after : change.before
    const value = rollback ? change.before : change.after
    const now = actual(ws, change)
    if (now === value) continue
    ensure(now === old, 'RECOVERY_REQUIRED', 'Unexpected edit to ' + change.key, 409)
    if (value !== null) atomic(path, value)
    else {
      unlinkSync(path)
      // Remove only empty containers belonging to the processed candidate/archive.
      if (change.zone === 'archives' || (change.zone === 'archRoot' && change.key.startsWith('.evolve/'))) {
        const end = change.zone === 'archives' ? ws.archives : join(ws.archRoot, '.evolve')
        for (let dir = dirname(path); dir !== end; dir = dirname(dir)) {
          try {
            rmdirSync(dir)
          } catch {
            break
          }
        }
      }
    }
    ensure(actual(ws, change) === value, 'RECOVERY_REQUIRED', 'Write verification failed: ' + change.key, 409)
    afterWrite?.(index)
  }
  verify(changes)
  persist(ws, { ...journal, committed: true, changes: [] })
  unlinkSync(journalPath(ws))
}
export function recover(
  ws: Workspace,
  rollback?: boolean,
  receipt?: { id: string; data: string },
  afterWrite?: (index: number) => void,
) {
  const journal = pending(ws)
  if (!journal) return
  if (journal.committed) {
    unlinkSync(journalPath(ws))
    return
  }
  if (rollback !== undefined) {
    const direction = rollback ? 'rollback' : 'continue'
    ensure(
      !journal.direction || journal.direction === direction,
      'RECOVERY_REQUIRED',
      'Finish the chosen recovery direction: ' + journal.direction,
      409,
    )
    journal.direction = direction
    if (receipt) {
      const key = operationKey(receipt.id)
      const prior = journal.changes.find((c) => c.zone === 'runtime' && c.key === key)
      ensure(
        receipt.id !== journal.id &&
          (prior
            ? (rollback ? prior.before : prior.after) === receipt.data
            : !existsSync(locate(ws, { zone: 'runtime', key }))),
        'OPERATION_CONFLICT',
        'Recovery operation id already in use',
        409,
      )
      if (!prior)
        journal.changes.push({
          zone: 'runtime',
          key,
          before: rollback ? receipt.data : null,
          after: rollback ? null : receipt.data,
        })
    }
    persist(ws, journal)
  }
  apply(ws, journal, afterWrite)
}

export class Transaction {
  readonly changes = new Map<string, Change>()
  private readonly guards: Array<() => void> = []
  guard(check: () => void) {
    this.guards.push(check)
  }
  constructor(readonly ws: Workspace) {}
  set(key: string, after: string | null, zone: Zone = 'archRoot', expected?: string | null) {
    const entry = { zone, key }
    const prior = this.changes.get(zone + ':' + key)
    const before = prior ? prior.before : actual(this.ws, { ...entry, before: null, after })
    ensure(expected === undefined || before === expected, 'REVISION_CONFLICT', 'Changed on disk: ' + key, 409)
    ensure(
      after === null || Buffer.byteLength(after) <= (zone === 'archRoot' ? 2 : 64) * 1024 * 1024,
      'FILE_TOO_LARGE',
      'Write exceeds file limit: ' + key,
      413,
    )
    this.changes.set(zone + ':' + key, { ...entry, before, after })
  }
  commit(id: string, afterWrite?: (index: number) => void) {
    const ws = this.ws
    ws.verify()
    ensure(!pending(ws), 'RECOVERY_REQUIRED', 'Recover pending transaction before editing', 409)
    const changes = [...this.changes.values()].filter((c) => c.before !== c.after)
    if (!changes.length) return
    for (const c of changes) {
      ensure(
        actual(ws, c) === c.before,
        'REVISION_CONFLICT',
        'File changed while preparing write: ' + c.key,
        409,
      )
    }
    for (const check of this.guards) check()
    const journal: Journal = { version: 1, root: ws.archRootId, rootInstance: ws.rootInstance, id, changes }
    persist(ws, journal)
    apply(ws, journal, afterWrite)
  }
}
export const operationKey = (id: string) => 'operations/' + digest(id) + '.json'

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { accessSync, constants, realpathSync } from 'node:fs'
import { delimiter, isAbsolute, join, relative, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { ensure, Problem } from '../packages/contracts/index.ts'
import type { Workspace } from '../packages/core/paths.ts'

export interface RpcEvent {
  method: string
  id?: string | number
  params: Record<string, unknown>
}
export interface AppServerRpc {
  request: (method: string, params: object) => Promise<unknown>
  notify: (method: string) => void
  reply: (id: string | number, result?: object) => void
  close: () => void
}
export type Connect = (event: (data: RpcEvent) => void, closed: () => void) => AppServerRpc
type Pending = {
  resolve: (value: unknown) => void
  reject: (e: Error) => void
  timer: ReturnType<typeof setTimeout>
}

function executable(ws: Workspace) {
  const explicit = process.env.ARCH_MODEL_CODEX_BIN
  const name = process.platform === 'win32' ? 'codex.exe' : 'codex'
  const candidates = explicit
    ? [explicit]
    : (process.env.PATH ?? '')
        .split(delimiter)
        .filter(isAbsolute)
        .map((dir) => join(dir, name))
  for (const file of candidates) {
    if (!isAbsolute(file)) continue
    try {
      const path = realpathSync.native(file)
      const rel = relative(ws.projectRoot, path)
      if (!rel.startsWith('..' + sep) && !isAbsolute(rel)) continue
      accessSync(path, constants.X_OK)
      return path
    } catch {}
  }
  throw new Problem(
    'CODEX_UNAVAILABLE',
    'Install Codex outside the project or set ARCH_MODEL_CODEX_BIN to an absolute executable path',
    503,
  )
}

export function connectCodex(ws: Workspace): Connect {
  return (event, closed) => {
    ws.verify()
    const child = spawn(executable(ws), ['app-server'], {
      cwd: ws.projectRoot,
      windowsHide: true,
      stdio: 'pipe',
      shell: false,
    })
    return stdio(child, event, closed)
  }
}

export function stdio(
  child: ChildProcessWithoutNullStreams,
  event: (data: RpcEvent) => void,
  closed: () => void,
): AppServerRpc {
  let number = 0,
    ended = false
  const pending = new Map<number, Pending>()
  const input = createInterface({ input: child.stdout, crlfDelay: Infinity })
  // Never forward the host's stderr, environment or authentication protocol.
  child.stderr.resume()
  function close() {
    if (ended) return
    ended = true
    input.close()
    for (const p of pending.values()) {
      clearTimeout(p.timer)
      p.reject(
        new Problem(
          'AGENT_DISCONNECTED',
          'Connection lost. Resume and inspect the last turn before sending anything else.',
          503,
        ),
      )
    }
    pending.clear()
    child.stdin.end()
    if (child.exitCode === null && !child.killed) child.kill()
    closed()
  }
  child.once('exit', close)
  child.once('error', close)
  child.stdin.on('error', close)
  child.stdout.on('error', close)
  input.on('line', (line) => {
    if (ended) return
    try {
      if (line.length > 16 * 1024 * 1024) throw Error('Oversize response')
      const data = JSON.parse(line)
      if (typeof data.method === 'string') {
        event({ method: data.method, id: data.id, params: data.params ?? {} })
        return
      }
      const entry = pending.get(data.id)
      if (!entry) return
      clearTimeout(entry.timer)
      pending.delete(data.id)
      if (data.error)
        entry.reject(
          new Problem(
            'AGENT_REQUEST_FAILED',
            'Codex rejected the request (' + String(data.error.code) + ')',
            502,
          ),
        )
      else entry.resolve(data.result)
    } catch {
      close()
    }
  })
  function send(message: object) {
    ensure(!ended, 'AGENT_DISCONNECTED', 'Codex connection closed', 503)
    child.stdin.write(JSON.stringify(message) + '\n')
  }
  return {
    request(method, params) {
      const id = ++number
      return new Promise((resolve, reject) => {
        const timer = setTimeout(close, 30000)
        pending.set(id, { resolve, reject, timer })
        try {
          send({ id, method, params })
        } catch (e) {
          pending.delete(id)
          clearTimeout(timer)
          reject(e)
        }
      })
    },
    notify: (method) => send({ method }),
    reply: (id, result) =>
      send(result ? { id, result } : { id, error: { code: -32601, message: 'Unsupported host request' } }),
    close,
  }
}

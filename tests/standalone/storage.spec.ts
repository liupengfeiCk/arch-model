import { describe, it, expect } from 'vitest'
import { mkdirSync, readFileSync, renameSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { DiagramRenderAdapter } from '../../src/diagram-render-adapter.ts'
import { acquire, flock, Transaction, recover, pending } from '../../packages/core/storage.ts'
import { bind, diagramPath } from '../../packages/core/paths.ts'
import {
  parseDiagram,
  mintId,
  formatDiagram,
  links,
  stepDigests,
  unbound,
  anchors,
} from '../../packages/core/diagrams.ts'
import { fixture, put } from './fixtures.ts'

describe('physical model', () => {
  it('R-04: only EAGAIN and EWOULDBLOCK signal flock contention', () => {
    const { root } = fixture()
    const path = join(root, 'test.lock')
    const errno = { EAGAIN: 11, EWOULDBLOCK: 35 }
    // Real descriptor, injected syscall result. Platform errno values differ.
    for (const code of [errno.EAGAIN, errno.EWOULDBLOCK, 1, 5, 95]) {
      const ffi = {
        os: { errno },
        load: () => ({ func: () => () => -1 }),
        errno: () => code,
      } as unknown as typeof import('koffi')
      const busy = code === errno.EAGAIN || code === errno.EWOULDBLOCK
      expect(() => flock(ffi, path)).toThrow(
        expect.objectContaining({
          code: busy ? 'WORKSPACE_BUSY' : 'LOCK_UNAVAILABLE',
          status: busy ? 409 : 503,
        }),
      )
    }
  })
  it('A20: converges on the same workspace and only one process can lock it', () => {
    const { ws, project, state } = fixture()
    const nested = join(project, 'pkg')
    mkdirSync(join(nested, '.arch'), { recursive: true })
    const parent = bind(project, state),
      child = bind(nested, state)
    expect(parent.archRootId).toBe(child.archRootId)
    expect(parent.projectRoot).toBe(realpathSync.native(nested))
    const release = acquire(parent)
    try {
      expect(() => acquire(child)).toThrow(/busy/)
    } finally {
      release()
    }
    acquire(child)()
    expect(() => ws.verify()).not.toThrow()
    renameSync(child.archRoot, join(nested, 'old'))
    mkdirSync(child.archRoot)
    expect(() => parent.verify()).toThrow(/changed/)
  })
  it('A10, A26: recovers interrupted writes while preserving third party edits', () => {
    const { ws } = fixture({ 'a.mmd': 'a', 'b.mmd': 'b' })
    const release = acquire(ws)
    try {
      const tx = new Transaction(ws)
      tx.set('a.mmd', 'first')
      tx.set('b.mmd', 'second')
      expect(() =>
        tx.commit('op', () => {
          throw Error('interrupt')
        }),
      ).toThrow('interrupt')
      expect(pending(ws)).toBeTruthy()
      const b = join(ws.archRoot, 'b.mmd')
      put(b, 'user')
      expect(() => recover(ws)).toThrow(/External/)
      expect(readFileSync(b, 'utf8')).toBe('user')
      put(b, 'b')
      recover(ws)
      expect(readFileSync(b, 'utf8')).toBe('second')
      expect(pending(ws)).toBeNull()
    } finally {
      release()
    }
  })
  it('A25: rejects invalid paths', () => {
    for (const path of [
      'a/.base/x.mmd',
      '../x.mmd',
      '.arch/x.mmd',
      'C:\\x.mmd',
      '/x.mmd',
      'con.mmd',
      'x.mmd:stream',
      '..//a.mmd',
    ]) {
      expect(() => diagramPath(path)).toThrow()
    }
  })
})
describe('document protocol', () => {
  it('A18, A39: round trips CRLF reviews, digits and old IDs, rejects orphans', () => {
    const body = 'flowchart LR\n A-->B   \n%% @author someone'
    const raw = (
      body +
      '\n\n%% @review id=r2 author=human kind=question status=open targets=A,B | why | two?\n%% @reply to=r2 author=agent:codex | ok\n'
    ).replaceAll('\n', '\r\n')
    const doc = parseDiagram(raw)
    expect(doc.body).toEqual(body)
    expect(doc.issues).toEqual([])
    expect(formatDiagram(body, doc.threads, raw)).toBe(raw)
    expect(parseDiagram('%% @reply to=r1 | hi').issues[0].line).toBe(1)
    expect(parseDiagram(raw + raw).issues).toHaveLength(1)
    const ids = ['aaaaaaaa', 'bbbbbbbb']
    expect(mintId(['r-aaaaaaaa'], () => ids.shift()!)).toBe('r-bbbbbbbb')
    expect(() => mintId(['r-aaaaaaaa'], () => 'aaaaaaaa')).toThrow()
  })
  it('R-11: retain extension fields on replies, reject ambiguous or malformed metadata', () => {
    const prefix = 'flowchart LR\n A-->B\n%% @review id=r2 targets=A custom=hi | question\n%% @reply '
    const raw = prefix + 'custom=yes to=r2 author=agent:codex ext.field=a=b | answer | extra'
    const doc = parseDiagram(raw)
    expect(doc.issues).toEqual([])
    expect(doc.threads[0].replies).toEqual([
      { author: 'agent:codex', message: 'answer | extra', extra: 'custom=yes ext.field=a=b' },
    ])
    doc.threads[0].status = 'resolved'
    expect(parseDiagram(formatDiagram(doc.body, doc.threads)).threads).toEqual(doc.threads)
    for (const bad of [
      'to=r2 bad',
      'to=r2 to=r2',
      'to=r2 author=a AUTHOR=b',
      'to=r2 author=a,b',
      'to=r2 custom=',
      'to=r3 custom=v',
    ]) {
      expect(parseDiagram(prefix + bad + ' | content').issues).toHaveLength(1)
    }
  })
  it('R-06: compound anchors and external links keep separate internal navigation targets', () => {
    const body =
      'flowchart LR\nA["X & Y"] & B -->|P & Q| C & D\nclick B "https://example.com/docs"\nclick C href "mailto:team@example.com"\nclick D href "./ok.mmd"'
    expect([...anchors(body).keys()].sort()).toEqual(['A', 'B', 'C', 'D', 'diagram'])
    const list = links('index.mmd', body, new Set(['ok.mmd']))
    expect(list).toMatchObject([
      { anchor: 'B', external: 'https://example.com/docs' },
      { anchor: 'C', external: 'mailto:team@example.com' },
      { anchor: 'D', target: 'ok.mmd' },
    ])
    expect(list.filter((l) => l.error || l.target)).toEqual([list[2]])
    for (const bad of [
      'click A callback',
      'click A href "file:///tmp/doc"',
      'click A href "javascript:noop()"',
      'click A href "https://"',
      'click A "//example.com"',
    ]) {
      const [item] = links('index.mmd', 'flowchart LR\nA-->B\n' + bad, new Set())
      expect(item.error).toBeTruthy()
      expect(item.external).toBeUndefined()
    }
  })
  it('A06, A40: resolves static links in the effective tree and catches shifted steps', () => {
    const text = 'sequenceDiagram\n  A->>B: hello\n%% @link #1 ../x.mmd "more"'
    const list = links('seq/y.mmd', text, new Set(['x.mmd']))
    expect(list).toMatchObject([{ line: 3, anchor: '#1', label: 'more', target: 'x.mmd' }])
    expect(list[0].error).toBeUndefined()
    expect(links('y.mmd', text, new Set())[0].error).toBeTruthy()
    const thread = {
      ...parseDiagram('%% @review id=r1 targets=#1 | hi').threads[0],
      stepDigests: stepDigests(text, ['#1']),
    }
    expect(unbound(thread, anchors(text))).toEqual([])
    expect(unbound({ ...thread, stepDigests: undefined }, anchors(text))).toEqual(['#1'])
    expect(unbound(thread, anchors(text.replace('hello', 'other')))).toEqual(['#1'])
  })
  it('C22: native clicks in a chain retain line numbers and ignore quoted labels and comments', () => {
    const body =
      'flowchart LR; A["text; click C href bad"]-->B; click A href "./ok.mmd" "a;b"\nB-->C; click B href "./missing.mmd";\n%% ignored; click C href "./comment.mmd"'
    const result = links('test.mmd', body, new Set(['ok.mmd']))
    expect(result).toHaveLength(2)
    expect(result[0]).toMatchObject({ line: 1, anchor: 'A', target: 'ok.mmd', label: 'a;b' })
    expect(result[0].error).toBeUndefined()
    expect(result[1]).toMatchObject({
      line: 2,
      anchor: 'B',
      error: expect.stringContaining('Missing target'),
    })
    const seq = 'sequenceDiagram\nAlice-->>Bob: response\nweb-api-->>Alice: next\n%% @link Alice ./ok.mmd'
    const ids = anchors(seq)
    expect([...ids.keys()]).toEqual(expect.arrayContaining(['Alice', 'Bob', 'web-api', '#1', '#2']))
    expect(ids.has('Alice-')).toBe(false)
    expect(links('seq.mmd', seq, new Set(['ok.mmd']))[0].error).toBeUndefined()
  })
  it('loads offline Mermaid diagrams in a real worker and recovers after an error', async () => {
    const renderer = new DiagramRenderAdapter()
    try {
      expect((await renderer.check('bogus')).ok).toBe(false)
      expect(await renderer.check('flowchart LR\nA-->B')).toEqual({ ok: true })
    } finally {
      await renderer.dispose()
    }
  })
})

it('A10 A26: a damaged journal freezes writes but leaves formal diagrams and recovery diagnostics readable', async () => {
  const { ws } = fixture({ 'a.mmd': 'flowchart TD\nA-->B' })
  const { Engine } = await import('../../packages/core/engine.ts')
  acquire(ws)()
  const path = join(ws.runtime, 'pending.json')
  put(path, '{"version":')
  const engine = new Engine(ws, { writer: true })
  const person = { channel: 'browser' as const, human: true }
  try {
    expect(await engine.run('get_status', {}, person)).toMatchObject({ recoveryRequired: true })
    expect(await engine.run('get_diagram', { path: 'a.mmd' }, person)).toMatchObject({
      body: 'flowchart TD\nA-->B',
    })
    expect(await engine.run('recovery_list', {}, person)).toMatchObject({
      recoveryError: expect.stringContaining('journal'),
    })
    await expect(
      engine.run(
        'diagram_write',
        {
          operationId: 'write',
          path: 'b.mmd',
          expectedRevision: null,
          intent: 'model',
          body: 'flowchart TD\nB-->A',
        },
        person,
      ),
    ).rejects.toMatchObject({ code: 'RECOVERY_REQUIRED' })
    expect(readFileSync(path, 'utf8')).toBe('{"version":')
  } finally {
    await engine.dispose()
  }
})
it('A18 A39: bad directives are quarantined while ordinary comments round trip', () => {
  for (const bad of [
    '%% @review id=r4 status=debated | hello',
    '%% @review id=r2 id=r3 | hello',
    '%% @reply to=r9 author=agent | missing',
    '%% @review id=r1 steps=broken | bad digest',
  ]) {
    const source = 'flowchart LR\nA-->B\n%% TODO explain\n' + bad + '\n%% @reviewer Alice'
    const doc = parseDiagram(source)
    expect(doc.issues[0]?.line).toBe(4)
    expect(doc.body).toContain('%% TODO explain\n%% @reviewer Alice')
  }
  for (const id of ['r1', 'r-8f3k2a', 'r-6q9j2a58', 'r-012345abcdef']) {
    const raw =
      'flowchart LR\nA-->B\n\n%% @review id=' +
      id +
      ' author=human kind=question status=open targets=diagram | issue\n'
    expect(formatDiagram(parseDiagram(raw).body, parseDiagram(raw).threads, raw)).toBe(raw)
  }
})

it('A20 A25: refuses a project-local runtime and isolates linked diagrams without following them', async () => {
  const { symlinkSync } = await import('node:fs')
  const { Model } = await import('../../packages/core/model.ts')
  const { project, ws, root } = fixture({ 'safe.mmd': 'flowchart TD\nA-->B' })
  expect(() => bind(project, join(project, 'runtime'))).toThrow(/outside the project/)
  const outside = join(root, 'outside')
  put(join(outside, 'other.mmd'), 'outside')
  symlinkSync(outside, join(ws.archRoot, 'foreign'), process.platform === 'win32' ? 'junction' : 'dir')
  const model = new Model(ws)
  expect(model.view().get('safe.mmd').body).toContain('A-->B')
  expect(model.errors.foreign).toContain('Linked')
  expect(() => model.view().get('foreign/other.mmd')).toThrow()
  const tx = new Transaction(ws)
  expect(() => tx.set('foreign/other.mmd', 'update')).toThrow(/refused/)
  expect(readFileSync(join(outside, 'other.mmd'), 'utf8')).toBe('outside')
})

import { randomInt } from 'node:crypto'
import { z } from 'zod'
import { isAnnotationCommentLine, parseAnnotationLine, parseReplyLine } from '../../src/annotations.ts'
import { extractMermaidEntities, computeLineDiff, computeDiagramDiff } from '../../src/git-diff.ts'
import { ensure, kinds, reviewId, Problem } from '../contracts/index.ts'
import { diagramPath, digest, message, sha } from './paths.ts'

export const threadSchema = z
  .object({
    id: reviewId,
    author: z.string().min(1),
    kind: z.enum(kinds),
    status: z.enum(['open', 'resolved']),
    targets: z.array(z.string()).min(1),
    message: z.string().min(1),
    replies: z.array(z.object({ author: z.string(), message: z.string(), extra: z.string().optional() })),
    stepDigests: z.record(z.string(), z.string()).optional(),
    testFailure: z.boolean().optional(),
    rerunPassed: z.boolean().optional(),
    rerunAfter: z.number().int().nonnegative().optional(),
    originReviewId: reviewId.optional(),
    originKey: z.string().optional(),
    extra: z.string().optional(),
  })
  .passthrough()
export type Thread = z.infer<typeof threadSchema>
export type Issue = { line: number; message: string }
export type Link = {
  line: number
  anchor: string
  label: string
  raw: string
  target?: string
  external?: string
  error?: string
  type: 'node' | 'state' | 'participant' | 'step'
}
export const clean = (s: string) => s.replace(/\s+/g, ' ').trim()
export function mintId(
  used: Iterable<string>,
  generate = () => Array.from({ length: 8 }, () => randomInt(36).toString(36)).join(''),
) {
  const seen = new Set(used)
  for (let i = 0; i <= 5; i++) {
    const value = 'r-' + generate()
    if (!seen.has(value)) return value
  }
  throw new Problem('ID_COLLISION', 'Unable to allocate unique review id', 409)
}

export function expandTargets(tokens: readonly string[]) {
  const result = new Set<string>()
  for (const token of tokens) {
    const range = /^#(\d+)(?:-|\.\.|~)#?(\d+)$/.exec(token)
    if (!range) {
      result.add(token)
      continue
    }
    const a = Number(range[1]),
      b = Number(range[2])
    ensure(
      a > 0 && b > 0 && Number.isSafeInteger(a) && Number.isSafeInteger(b) && Math.abs(a - b) < 200,
      'INVALID_RANGE',
      'Invalid step range',
    )
    for (let n = Math.min(a, b); n <= Math.max(a, b); n++) result.add('#' + n)
  }
  ensure(result.size > 0 && result.size <= 256, 'INVALID_RANGE', 'Choose one or more targets')
  return [...result]
}
function parseReview(line: string, n: number): Thread {
  const base = parseAnnotationLine(line, n)
  ensure(base && base.message && line.includes('|'), 'INVALID_TRAILER', 'Expected review id and message')
  const fields = line
    .slice(0, line.indexOf('|'))
    .trim()
    .replace(/^%%\s*@review\s+/i, '')
    .split(/\s+/)
  const meta = Object.fromEntries(fields.map((s) => [s.split('=')[0], s.slice(s.indexOf('=') + 1)]))
  ensure(reviewId.safeParse(meta.id).success && meta.id === base.id, 'INVALID_TRAILER', 'Invalid review id')
  ensure(
    new Set(fields.filter((s) => s.includes('=')).map((s) => s.split('=')[0])).size ===
      fields.filter((s) => s.includes('=')).length,
    'INVALID_TRAILER',
    'Repeated annotation field',
  )
  ensure(
    !meta.status || /^(open|resolved|closed|done)$/i.test(meta.status),
    'INVALID_TRAILER',
    'Invalid review status',
  )
  ensure(!meta.author || base.author === meta.author, 'INVALID_TRAILER', 'Invalid author')
  ensure(
    !meta.steps || /^#\d+:[0-9a-f]{64}(,#\d+:[0-9a-f]{64})*$/.test(meta.steps),
    'INVALID_TRAILER',
    'Invalid step digest',
  )
  ensure(
    !meta.failure || (meta.failure === 'test' && base.kind === 'drift'),
    'INVALID_TRAILER',
    'Invalid test failure',
  )
  ensure(
    !meta.rerun || (meta.rerun === 'passed' && meta.failure === 'test'),
    'INVALID_TRAILER',
    'Invalid rerun',
  )
  ensure(
    meta.rerunAfter === undefined || (meta.failure === 'test' && /^\d{1,8}$/.test(meta.rerunAfter)),
    'BAD_TRAILER',
    'Invalid rerun reply marker',
  )
  const extras = fields.filter(
    (s) => !/^(id|author|kind|status|targets|steps|failure|rerun|rerunAfter|origin|originId)=/.test(s),
  )
  return threadSchema.parse({
    id: base.id,
    author: base.author,
    kind: base.kind,
    status: base.status,
    message: base.message,
    replies: [],
    targets: expandTargets(base.targets),
    ...(meta.steps
      ? { stepDigests: Object.fromEntries(meta.steps.split(',').map((s: string) => s.split(':'))) }
      : {}),
    ...(meta.failure === 'test' ? { testFailure: true } : {}),
    ...(meta.rerun === 'passed' ? { rerunPassed: true } : {}),
    ...(meta.rerunAfter !== undefined ? { rerunAfter: Number(meta.rerunAfter) } : {}),
    ...(meta.originId ? { originReviewId: meta.originId } : {}),
    ...(meta.origin ? { originKey: decodeURIComponent(meta.origin) } : {}),
    ...(extras.length ? { extra: extras.join(' ') } : {}),
  })
}
export function parseDiagram(raw: string) {
  const issues: Issue[] = [],
    lines: string[] = [],
    threads: Thread[] = []
  const seen = new Map<string, Thread>()
  raw
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .forEach((line, index) => {
      const n = index + 1
      if (!isAnnotationCommentLine(line)) {
        lines.push(line)
        return
      }
      try {
        if (/^\s*%%\s*@review\b/i.test(line)) {
          const t = parseReview(line, n)
          ensure(!seen.has(t.id), 'DUPLICATE_ID', 'Duplicate review id ' + t.id)
          seen.set(t.id, t)
          threads.push(t)
        } else {
          const entry = parseReplyLine(line, n)
          const fields = line
            .slice(0, line.indexOf('|'))
            .trim()
            .replace(/^%%\s*@reply\s+/i, '')
            .split(/\s+/)
          const keys = fields.map((s) => s.split('=')[0].toLowerCase())
          const value = (key: string) => fields[keys.indexOf(key)]?.slice(key.length + 1)
          ensure(
            entry &&
              entry.message &&
              line.includes('|') &&
              seen.has(entry.to) &&
              fields.every((s) => /^[\w.-]+=[^\s|]+$/.test(s)) &&
              new Set(keys).size === keys.length &&
              value('to') === entry.to &&
              (!keys.includes('author') || value('author') === entry.author),
            'INVALID_REPLY',
            'Malformed or orphan reply',
          )
          const extra = fields.filter((_, i) => !['to', 'author'].includes(keys[i])).join(' ')
          seen
            .get(entry.to)!
            .replies.push({ author: entry.author, message: entry.message, ...(extra ? { extra } : {}) })
        }
      } catch (e) {
        issues.push({ line: n, message: message(e) })
      }
    })
  while (lines.at(-1) === '') lines.pop()
  const body = lines.join('\n')
  return { body, bodyDigest: sha(body), threads, issues }
}
export function bodyOnly(raw: string) {
  ensure(
    !raw.split(/\r\n?|\n/).some(isAnnotationCommentLine),
    'INVALID_BODY',
    'Use review actions to change discussions',
  )
  return parseDiagram(raw).body
}
export function formatDiagram(body: string, threads: Thread[], original = '') {
  const lines = threads.flatMap((t) => {
    const attrs = [
      'id=' + t.id,
      'author=' + t.author,
      'kind=' + t.kind,
      'status=' + t.status,
      'targets=' + t.targets.join(','),
      t.stepDigests && Object.keys(t.stepDigests).length
        ? 'steps=' +
          Object.entries(t.stepDigests)
            .map(([k, v]) => k + ':' + v)
            .join(',')
        : '',
      t.testFailure ? 'failure=test' : '',
      t.rerunPassed ? 'rerun=passed' : '',
      t.rerunAfter !== undefined ? 'rerunAfter=' + t.rerunAfter : '',
      t.originReviewId ? 'originId=' + t.originReviewId : '',
      t.originKey ? 'origin=' + encodeURIComponent(t.originKey) : '',
      t.extra,
    ]
      .filter(Boolean)
      .join(' ')
    return [
      '%% @review ' + attrs + ' | ' + clean(t.message),
      ...t.replies.map(
        (r) =>
          '%% @reply to=' +
          t.id +
          ' author=' +
          r.author +
          (r.extra ? ' ' + r.extra : '') +
          ' | ' +
          clean(r.message),
      ),
    ]
  })
  const text = body + (lines.length ? '\n\n' + lines.join('\n') : '') + '\n'
  const encoded =
    (original.startsWith('\uFEFF') ? '\uFEFF' : '') +
    text.replaceAll('\n', original.includes('\r\n') ? '\r\n' : '\n')
  const result = parseDiagram(encoded)
  ensure(
    result.body === body && !result.issues.length && digest(result.threads) === digest(threads),
    'INVALID_TRAILER',
    'Review cannot be losslessly encoded',
  )
  return encoded
}

// Native Mermaid statements can share a source line. Preserve quoted
// labels, comments and the line number used in check diagnostics.
function* statements(body: string) {
  const native = /^\s*(?:flowchart|graph|classDiagram)\b/m.test(body)
  for (const [index, source] of body.split('\n').entries()) {
    if (!native || source.trimStart().startsWith('%%')) {
      yield { index, line: source }
      continue
    }
    let start = 0,
      quoted = false
    for (let i = 0; i < source.length; i++) {
      if (quoted && source[i] === '\\') {
        i++
        continue
      }
      if (source[i] === '"') quoted = !quoted
      if (quoted) continue
      if (source.startsWith('%%', i)) {
        yield { index, line: source.slice(start, i) }
        start = source.length
        break
      }
      if (source[i] === ';') {
        yield { index, line: source.slice(start, i) }
        start = i + 1
      }
    }
    if (start < source.length) yield { index, line: source.slice(start) }
  }
}
export function anchors(body: string) {
  if (body.includes(';')) body = [...statements(body)].map((s) => s.line).join('\n')
  const map = new Map([...extractMermaidEntities(body)].map(([id, entity]) => [id, entity.signature]))
  // A declaration without edges, labels or members is still an addressable node.
  for (const line of body.split('\n')) {
    const m = /^\s*(?:state\s+|class\s+)?([\w-]+)\s*;?\s*$/.exec(line)
    if (m && !map.has(m[1]) && !/^(end|else|sequenceDiagram|classDiagram|stateDiagram-v2)$/.test(m[1]))
      map.set(m[1], m[1])
  }
  map.set('diagram', 'diagram')
  return map
}
export function stepDigests(body: string, targets: string[]) {
  const map = anchors(body)
  const result: Record<string, string> = {}
  for (const key of targets) {
    ensure(map.has(key), 'ANCHOR_MISSING', 'Unknown target: ' + key, 422)
    if (key.startsWith('#')) result[key] = digest(map.get(key))
  }
  return Object.keys(result).length ? result : undefined
}
export function unbound(t: Thread, map: Map<string, string>) {
  return t.targets.filter(
    (key) => !map.has(key) || (key.startsWith('#') && t.stepDigests?.[key] !== digest(map.get(key))),
  )
}

export function linkTarget(path: string, raw: string) {
  ensure(!raw.startsWith('/') && !raw.includes('\\'), 'INVALID_LINK', 'Absolute paths are not supported')
  const segments = path.split('/').slice(0, -1)
  for (const part of raw.split('/')) {
    if (part === '.') continue
    if (part === '..') {
      ensure(segments.pop(), 'INVALID_LINK', 'Link escapes diagram root')
      continue
    }
    ensure(part && !part.startsWith('.'), 'INVALID_LINK', 'Invalid diagram link')
    segments.push(part)
  }
  return diagramPath(segments.join('/'))
}
export function links(path: string, body: string, visible: Set<string>) {
  const result: Link[] = [],
    map = anchors(body)
  const sequence = /^\s*sequenceDiagram\b/m.test(body),
    state = /^\s*stateDiagram(?:-v2)?\b/m.test(body)
  const bindings = new Map<string, Link>()
  for (const { index, line } of statements(body)) {
    const isDirective = /^\s*%%\s*@link\b/.test(line)
    const isClick = /^\s*click\s/.test(line)
    if (!isDirective && !isClick) continue
    const m = isDirective
      ? /^\s*%%\s*@link\s+(\S+)\s+(\S+)(?:\s+"([^"]*)")?\s*$/.exec(line)
      : /^\s*click\s+(\S+)\s+(?:href\s+)?"([^"]+)"(?:\s+"([^"]*)")?(?:\s+_\w+)?\s*;?\s*$/.exec(line)
    const anchor = m?.[1] ?? '',
      raw = m?.[2] ?? ''
    const link: Link = {
      line: index + 1,
      anchor,
      raw,
      label: m?.[3] || raw,
      type: sequence ? (anchor.startsWith('#') ? 'step' : 'participant') : state ? 'state' : 'node',
    }
    try {
      ensure(m && isDirective === (sequence || state), 'INVALID_LINK', 'Unsupported link directive')
      if (isClick && /^(?:https?:\/\/|mailto:)/i.test(raw)) {
        const url = new URL(raw)
        ensure(
          !/[\s\\]/.test(raw) && (url.protocol === 'mailto:' ? !!url.pathname : !!url.hostname),
          'INVALID_LINK',
          'Invalid external address',
        )
        link.external = url.href
      } else {
        ensure(
          !isClick || /^\s*click\s+\S+\s+href\s+/.test(line),
          'INVALID_LINK',
          'Internal links require href',
        )
        link.target = linkTarget(path, raw)
        ensure(visible.has(link.target), 'INVALID_LINK', 'Missing target ' + link.target)
      }
      ensure(map.has(anchor) && anchor !== 'diagram', 'INVALID_LINK', 'Missing link anchor ' + anchor)
    } catch (e) {
      link.error = message(e)
    }
    const prior = bindings.get(anchor)
    if (prior && anchor) {
      if (
        (prior.target && prior.target === link.target) ||
        (prior.external && prior.external === link.external)
      )
        continue
      prior.error = link.error = 'Conflicting bindings for ' + anchor
    }
    result.push(link)
    bindings.set(anchor, link)
  }
  return result
}
export function diff(base: string | null, current: string | null, ref: string) {
  const before = base ?? '',
    after = current ?? ''
  const details = computeDiagramDiff(base, after, ref)
  return {
    ...details,
    ...computeLineDiff(before, after),
    fileStatus:
      base === current ? 'unchanged' : base === null ? 'added' : current === null ? 'deleted' : 'modified',
  }
}

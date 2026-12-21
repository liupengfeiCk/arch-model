/**
 * Structured inline collaboration & review annotations stored as standard
 * Mermaid `%% @review` and `%% @reply` trailer comments inside `.arch/*.mmd`.
 *
 * Canonical single-line format:
 *   %% @review id=r1 author=ai:architect kind=proposal status=open targets=CleanupProtocol | 把保存与删除清理合并成共性协议，请复核
 *   %% @reply to=r1 author=ai:verifier | 保存空角色时源码仍会扫描孤儿，与图上语义有偏差
 *   %% @reply to=r1 author=human | 以图为准，让实现者改代码别再空目标扫描
 *
 * Rules:
 * - 100% standard Mermaid comments (`%% ...`), ignored by every Mermaid renderer.
 * - Zero non-`.mmd` sidecar files under `.arch/`.
 * - Mutations ONLY touch `%% @review` / `%% @reply` lines and never alter the Mermaid diagram body.
 * @module dsh-harness-arch-model-bundle/annotations
 */

export type ArchAnnotationKind = 'proposal' | 'impl' | 'question' | 'design' | 'commonality' | 'drift'
export type ArchAnnotationStatus = 'open' | 'resolved'

export interface ArchAnnotationReply {
  /** e.g. `human`, `ai:architect`, `ai:verifier`, `ai:implementer`. */
  readonly author: string
  readonly message: string
  /** 1-based line number in the `.mmd` file. */
  readonly line: number
}

export interface ArchAnnotation {
  readonly id: string
  /** e.g. `human`, `ai`, `ai:architect`, `ai:verifier`, `ai:implementer`. */
  readonly author: string
  readonly kind: ArchAnnotationKind
  readonly status: ArchAnnotationStatus
  /** Target Mermaid node/cluster/participant IDs, `#N` sequence steps, or `['diagram']`. */
  readonly targets: readonly string[]
  readonly message: string
  /** Threaded follow-up replies (`%% @reply to=<id> ...`) in file order. */
  readonly replies: readonly ArchAnnotationReply[]
  /** 1-based line number in the `.mmd` file. */
  readonly line: number
}

export interface AddAnnotationInput {
  readonly author?: string | undefined
  readonly kind: ArchAnnotationKind
  readonly targets: readonly string[]
  readonly message: string
  readonly id?: string | undefined
}

export interface ReplyAnnotationInput {
  readonly author?: string | undefined
  readonly message: string
}

const REVIEW_LINE_RE = /^\s*%%\s*@review\b(.*)$/i
const REPLY_LINE_RE = /^\s*%%\s*@reply\b(.*)$/i

function normalizeKind(raw: string | undefined): ArchAnnotationKind {
  const value = (raw ?? '').trim().toLowerCase()
  switch (value) {
    case 'proposal':
    case 'intent':
    case 'rationale':
    case 'tradeoff':
    case 'decision':
    case 'change':
    case 'design-intent':
      return 'proposal'
    case 'impl':
    case 'todo':
    case 'pending-impl':
    case 'implement':
    case 'code-todo':
    case 'handoff':
      return 'impl'
    case 'drift':
    case 'mismatch':
    case 'bug':
    case 'code-drift':
    case 'blocker':
    case 'impl-blocker':
      return 'drift'
    case 'commonality':
    case 'duplicate':
    case 'duplication':
    case 'reuse':
    case 'abstract':
      return 'commonality'
    case 'question':
    case 'note':
    case 'ask':
      return 'question'
    case 'design':
    case 'warning':
    case 'suggestion':
    default:
      return 'design'
  }
}

function normalizeStatus(raw: string | undefined): ArchAnnotationStatus {
  const value = (raw ?? '').trim().toLowerCase()
  if (value === 'resolved' || value === 'done' || value === 'closed') {
    return 'resolved'
  }
  return 'open'
}

function sanitizeToken(raw: string): string {
  return raw.replace(/[\r\n\t|]/g, ' ').replace(/\s+/g, ' ').trim()
}

function sanitizeTargets(rawTargets: readonly string[]): string[] {
  const seen = new Set<string>()
  const cleaned: string[] = []
  for (const item of rawTargets) {
    const token = item
      .trim()
      .replace(/^@+/, '')
      .replace(/[\r\n|,]/g, '')
      .trim()
    if (token.length === 0) continue
    if (token.toLowerCase() === 'diagram') {
      return ['diagram']
    }
    if (!seen.has(token)) {
      seen.add(token)
      cleaned.push(token)
    }
  }
  return cleaned.length > 0 ? cleaned : ['diagram']
}

function sanitizeAuthor(raw: string | undefined): string {
  const cleaned = (raw ?? 'human')
    .trim()
    .replace(/[\s|=,\r\n\t\x00-\x1f]/g, '')
    .slice(0, 64)
  return cleaned.length > 0 ? cleaned : 'human'
}

function sanitizeId(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined
  const cleaned = raw.trim().replace(/[^A-Za-z0-9_-]/g, '')
  return cleaned.length > 0 ? cleaned : undefined
}

function sanitizeMessage(raw: string): string {
  return raw.replace(/\r?\n+/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * Returns true if a single line is a `%% @review` or `%% @reply` comment line.
 */
export function isAnnotationCommentLine(lineText: string): boolean {
  return REVIEW_LINE_RE.test(lineText) || REPLY_LINE_RE.test(lineText)
}

/**
 * Strip `%% @review` and `%% @reply` trailer comment lines from a Mermaid source
 * so Git body diffs compare only real architecture diagram content.
 */
export function stripAnnotationLines(mermaid: string): string {
  if (!mermaid.includes('@review') && !mermaid.includes('@reply')) {
    return mermaid.replace(/[ \t]*(\r?\n)*$/, '')
  }
  const kept = mermaid
    .split(/\r?\n/)
    .filter(line => !isAnnotationCommentLine(line))
  let end = kept.length
  while (end > 0 && kept[end - 1]!.trim() === '') {
    end -= 1
  }
  return kept.slice(0, end).join('\n')
}

/**
 * Parse a single `%% @review ...` line. Returns `null` if the line is not a review annotation.
 */
export function parseAnnotationLine(lineText: string, lineNumber: number): ArchAnnotation | null {
  const match = REVIEW_LINE_RE.exec(lineText)
  if (match === null) return null

  const body = (match[1] ?? '').trim()
  if (body.length === 0) return null

  const pipeIdx = body.indexOf('|')
  const metaPart = pipeIdx >= 0 ? body.slice(0, pipeIdx).trim() : body
  const rawMessage = pipeIdx >= 0 ? body.slice(pipeIdx + 1).trim() : ''

  const fields = new Map<string, string>()
  const bareTokens: string[] = []

  for (const token of metaPart.split(/\s+/).filter(Boolean)) {
    const eqIdx = token.indexOf('=')
    if (eqIdx > 0) {
      const key = token.slice(0, eqIdx).trim().toLowerCase()
      const val = token.slice(eqIdx + 1).trim()
      if (key.length > 0) fields.set(key, val)
    } else {
      bareTokens.push(token)
    }
  }

  // Tolerate shorthand like `@NodeA,NodeB` in metadata if `targets=` was omitted.
  const rawTargetsStr = fields.get('targets')
    ?? fields.get('target')
    ?? fields.get('nodes')
    ?? fields.get('node')
    ?? bareTokens.find(t => t.startsWith('@'))
    ?? 'diagram'

  const targets = sanitizeTargets(rawTargetsStr.split(','))
  const id = sanitizeId(fields.get('id')) ?? `line-${lineNumber}`
  const author = sanitizeAuthor(fields.get('author') ?? 'ai')
  const kind = normalizeKind(fields.get('kind') ?? fields.get('type'))
  const status = normalizeStatus(fields.get('status'))
  const message = sanitizeMessage(rawMessage.length > 0 ? rawMessage : bareTokens.filter(t => !t.startsWith('@')).join(' '))

  return {
    id,
    author,
    kind,
    status,
    targets,
    message,
    replies: [],
    line: lineNumber,
  }
}

export interface ParsedReplyLine {
  readonly to: string
  readonly author: string
  readonly message: string
  readonly line: number
}

/**
 * Parse a single `%% @reply to=<id> author=<author> | <message>` line.
 */
export function parseReplyLine(lineText: string, lineNumber: number): ParsedReplyLine | null {
  const match = REPLY_LINE_RE.exec(lineText)
  if (match === null) return null

  const body = (match[1] ?? '').trim()
  if (body.length === 0) return null

  const pipeIdx = body.indexOf('|')
  const metaPart = pipeIdx >= 0 ? body.slice(0, pipeIdx).trim() : body
  const rawMessage = pipeIdx >= 0 ? body.slice(pipeIdx + 1).trim() : ''

  const fields = new Map<string, string>()
  const bareTokens: string[] = []
  for (const token of metaPart.split(/\s+/).filter(Boolean)) {
    const eqIdx = token.indexOf('=')
    if (eqIdx > 0) {
      const key = token.slice(0, eqIdx).trim().toLowerCase()
      const val = token.slice(eqIdx + 1).trim()
      if (key.length > 0) fields.set(key, val)
    } else {
      bareTokens.push(token)
    }
  }

  const to = sanitizeId(fields.get('to') ?? fields.get('id') ?? fields.get('parent') ?? bareTokens[0])
  if (to === undefined) return null

  const author = sanitizeAuthor(fields.get('author') ?? 'human')
  const message = sanitizeMessage(rawMessage.length > 0 ? rawMessage : bareTokens.slice(1).join(' '))
  if (message.length === 0) return null

  return {
    to,
    author,
    message,
    line: lineNumber,
  }
}

/**
 * Parse all `%% @review` annotations (with threaded `%% @reply` children) from a `.mmd` source string.
 */
export function parseAnnotations(mermaid: string): readonly ArchAnnotation[] {
  if (!mermaid.includes('@review')) return []
  const lines = mermaid.split(/\r?\n/)
  const annotations: Array<{
    readonly id: string
    readonly author: string
    readonly kind: ArchAnnotationKind
    readonly status: ArchAnnotationStatus
    readonly targets: readonly string[]
    readonly message: string
    readonly replies: ArchAnnotationReply[]
    readonly line: number
  }> = []
  const byId = new Map<string, (typeof annotations)[number]>()

  for (let i = 0; i < lines.length; i += 1) {
    const lineText = lines[i]!
    const parsed = parseAnnotationLine(lineText, i + 1)
    if (parsed !== null) {
      const entry = { ...parsed, replies: [] as ArchAnnotationReply[] }
      annotations.push(entry)
      byId.set(entry.id, entry)
      continue
    }
    const reply = parseReplyLine(lineText, i + 1)
    if (reply !== null) {
      const parent = byId.get(reply.to)
      if (parent !== undefined) {
        parent.replies.push({
          author: reply.author,
          message: reply.message,
          line: reply.line,
        })
      }
    }
  }
  return annotations
}

/**
 * Fast count of `status=open` review annotations in a `.mmd` file.
 */
export function countOpenAnnotations(mermaid: string): number {
  if (!mermaid.includes('@review')) return 0
  let open = 0
  const lines = mermaid.split(/\r?\n/)
  for (let i = 0; i < lines.length; i += 1) {
    const parsed = parseAnnotationLine(lines[i]!, i + 1)
    if (parsed !== null && parsed.status === 'open') open += 1
  }
  return open
}

/**
 * Serialize one annotation into a canonical `%% @review` single-line Mermaid comment.
 */
export function formatAnnotationLine(annotation: {
  readonly id: string
  readonly author: string
  readonly kind: ArchAnnotationKind
  readonly status: ArchAnnotationStatus
  readonly targets: readonly string[]
  readonly message: string
}): string {
  const id = sanitizeId(annotation.id) ?? 'r1'
  const author = sanitizeAuthor(annotation.author)
  const kind = normalizeKind(annotation.kind)
  const status = normalizeStatus(annotation.status)
  const targets = sanitizeTargets(annotation.targets).join(',')
  const message = sanitizeToken(annotation.message)
  return `%% @review id=${id} author=${author} kind=${kind} status=${status} targets=${targets} | ${message}`
}

/**
 * Serialize one reply into a canonical `%% @reply` single-line Mermaid comment.
 */
export function formatReplyLine(reply: {
  readonly to: string
  readonly author: string
  readonly message: string
}): string {
  const to = sanitizeId(reply.to) ?? 'r1'
  const author = sanitizeAuthor(reply.author)
  const message = sanitizeToken(reply.message)
  return `%% @reply to=${to} author=${author} | ${message}`
}

function nextAnnotationId(existing: readonly ArchAnnotation[], preferred?: string): string {
  const used = new Set(existing.map(a => a.id))
  const cleanPreferred = sanitizeId(preferred)
  if (cleanPreferred !== undefined && !used.has(cleanPreferred)) {
    return cleanPreferred
  }
  let maxNum = 0
  for (const item of existing) {
    const m = /^r(\d+)$/i.exec(item.id)
    if (m !== null) {
      const n = Number(m[1])
      if (Number.isFinite(n) && n > maxNum) maxNum = n
    }
  }
  let candidate = maxNum + 1
  while (used.has(`r${candidate}`)) candidate += 1
  return `r${candidate}`
}

function detectEol(content: string): string {
  return content.includes('\r\n') ? '\r\n' : '\n'
}

/**
 * Append a new `%% @review` annotation at the end of a `.mmd` source string without touching the diagram body.
 */
export function appendAnnotationToMermaid(
  mermaid: string,
  input: AddAnnotationInput,
): { readonly mermaid: string; readonly annotation: ArchAnnotation } {
  const message = sanitizeMessage(input.message)
  if (message.length === 0) {
    throw new Error('Annotation message must not be empty.')
  }

  const existing = parseAnnotations(mermaid)
  const id = nextAnnotationId(existing, input.id)
  const author = sanitizeAuthor(input.author ?? 'human')
  const kind = normalizeKind(input.kind)
  const targets = sanitizeTargets(input.targets)
  const lineText = formatAnnotationLine({
    id,
    author,
    kind,
    status: 'open',
    targets,
    message,
  })

  const eol = detectEol(mermaid)
  const trimmedEnd = mermaid.replace(/[ \t]*(\r?\n)*$/, '')
  const lastNonEmptyLine = trimmedEnd.split(/\r?\n/).at(-1) ?? ''
  const hadAnnotationsAtEnd = existing.length > 0 && isAnnotationCommentLine(lastNonEmptyLine)

  let updated: string
  if (trimmedEnd.length === 0) {
    updated = `${lineText}${eol}`
  } else if (hadAnnotationsAtEnd) {
    updated = `${trimmedEnd}${eol}${lineText}${eol}`
  } else {
    updated = `${trimmedEnd}${eol}${eol}${lineText}${eol}`
  }

  const parsed = parseAnnotations(updated)
  const created = parsed.find(a => a.id === id) ?? {
    id,
    author,
    kind,
    status: 'open' as const,
    targets,
    message,
    replies: [],
    line: updated.split(/\r?\n/).length - 1,
  }
  return { mermaid: updated, annotation: created }
}

/**
 * Append a threaded `%% @reply` right after the target `%% @review` (and any existing replies to it).
 */
export function appendReplyToMermaid(
  mermaid: string,
  annotationId: string,
  input: ReplyAnnotationInput,
): { readonly mermaid: string; readonly found: boolean } {
  const message = sanitizeMessage(input.message)
  if (message.length === 0) {
    throw new Error('Reply message must not be empty.')
  }

  const eol = detectEol(mermaid)
  const hadTrailingNewline = /\r?\n$/.test(mermaid)
  const rawLines = mermaid.split(/\r?\n/)
  const lines = hadTrailingNewline && rawLines.at(-1) === '' ? rawLines.slice(0, -1) : rawLines

  let reviewIdx = -1
  let insertAfterIdx = -1
  for (let i = 0; i < lines.length; i += 1) {
    const ann = parseAnnotationLine(lines[i]!, i + 1)
    if (ann !== null && ann.id === annotationId) {
      reviewIdx = i
      insertAfterIdx = i
      continue
    }
    if (reviewIdx >= 0) {
      const reply = parseReplyLine(lines[i]!, i + 1)
      if (reply !== null && reply.to === annotationId) {
        insertAfterIdx = i
      }
    }
  }

  if (reviewIdx < 0) return { mermaid, found: false }

  const replyLine = formatReplyLine({
    to: annotationId,
    author: sanitizeAuthor(input.author ?? 'human'),
    message,
  })
  lines.splice(insertAfterIdx + 1, 0, replyLine)
  return {
    mermaid: `${lines.join(eol)}${eol}`,
    found: true,
  }
}

/**
 * Update the `status` (`open` | `resolved`) of a single `%% @review` line in-place.
 */
export function setAnnotationStatusInMermaid(
  mermaid: string,
  annotationId: string,
  status: ArchAnnotationStatus,
): { readonly mermaid: string; readonly found: boolean } {
  const eol = detectEol(mermaid)
  const lines = mermaid.split(/\r?\n/)
  let found = false

  for (let i = 0; i < lines.length; i += 1) {
    const parsed = parseAnnotationLine(lines[i]!, i + 1)
    if (parsed !== null && parsed.id === annotationId) {
      lines[i] = formatAnnotationLine({
        ...parsed,
        status: normalizeStatus(status),
      })
      found = true
      break
    }
  }

  if (!found) return { mermaid, found: false }
  return { mermaid: lines.join(eol), found: true }
}

function cleanTrailingWhitespaceAfterRemoval(lines: string[], eol: string): string {
  // Collapse trailing empty lines so removing the last review block leaves a clean single trailing newline.
  let end = lines.length
  while (end > 0 && lines[end - 1]!.trim() === '') {
    end -= 1
  }
  const kept = lines.slice(0, end)
  return kept.length === 0 ? '' : `${kept.join(eol)}${eol}`
}

/**
 * Delete a single `%% @review` annotation line and all its threaded `%% @reply` lines.
 */
export function deleteAnnotationFromMermaid(
  mermaid: string,
  annotationId: string,
): { readonly mermaid: string; readonly found: boolean } {
  const eol = detectEol(mermaid)
  const lines = mermaid.split(/\r?\n/)
  const kept: string[] = []
  let found = false

  for (let i = 0; i < lines.length; i += 1) {
    const lineText = lines[i]!
    const parsed = parseAnnotationLine(lineText, i + 1)
    if (parsed !== null && parsed.id === annotationId) {
      found = true
      continue
    }
    const reply = parseReplyLine(lineText, i + 1)
    if (reply !== null && reply.to === annotationId) {
      continue
    }
    kept.push(lineText)
  }

  if (!found) return { mermaid, found: false }
  return { mermaid: cleanTrailingWhitespaceAfterRemoval(kept, eol), found: true }
}

/**
 * Remove all `status=resolved` `%% @review` lines and their threaded `%% @reply` lines.
 */
export function clearResolvedAnnotationsFromMermaid(
  mermaid: string,
): { readonly mermaid: string; readonly removedCount: number } {
  const eol = detectEol(mermaid)
  const lines = mermaid.split(/\r?\n/)
  const resolvedIds = new Set<string>()
  for (let i = 0; i < lines.length; i += 1) {
    const parsed = parseAnnotationLine(lines[i]!, i + 1)
    if (parsed !== null && parsed.status === 'resolved') {
      resolvedIds.add(parsed.id)
    }
  }

  if (resolvedIds.size === 0) return { mermaid, removedCount: 0 }

  const kept: string[] = []
  for (let i = 0; i < lines.length; i += 1) {
    const lineText = lines[i]!
    const parsed = parseAnnotationLine(lineText, i + 1)
    if (parsed !== null && resolvedIds.has(parsed.id)) continue
    const reply = parseReplyLine(lineText, i + 1)
    if (reply !== null && resolvedIds.has(reply.to)) continue
    kept.push(lineText)
  }

  return {
    mermaid: cleanTrailingWhitespaceAfterRemoval(kept, eol),
    removedCount: resolvedIds.size,
  }
}

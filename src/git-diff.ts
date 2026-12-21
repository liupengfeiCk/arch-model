/**
 * Git-driven architecture diff engine for `.arch/*.mmd`.
 *
 * Computes:
 * 1. File-level git status (`added` | `modified`) under `.arch/` against `HEAD`
 *    (strictly comparing Mermaid diagram body with `%% @review`/`%% @reply` stripped,
 *    so leaving review comments never falsely marks an unchanged diagram as modified!).
 * 2. Structural Mermaid entity diff (`added` / `modified` with before→after labels / `removed`)
 *    across `flowchart`, `classDiagram`, `stateDiagram-v2`, and `sequenceDiagram`.
 * 3. Lightweight unified line diff for the UI's `Diff` view mode.
 *
 * Zero external dependencies; degrades silently when the workspace is not a Git repository.
 * @module dsh-harness-arch-model-bundle/git-diff
 */

import { execFile } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import { relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { stripAnnotationLines } from './annotations.ts'

const execFileAsync = promisify(execFile)

export type ArchGitFileStatus = 'added' | 'modified'

export interface DiagramNodeDiff {
  readonly id: string
  readonly status: 'added' | 'modified'
  readonly beforeLabel?: string | undefined
  readonly afterLabel?: string | undefined
}

export interface DiagramRemovedNode {
  readonly id: string
  readonly label: string
}

export interface DiagramDiffLine {
  readonly type: 'context' | 'add' | 'del'
  readonly text: string
  readonly oldLine?: number | undefined
  readonly newLine?: number | undefined
}

export interface DiagramDiff {
  readonly fileStatus: 'added' | 'modified' | 'unchanged'
  readonly baseRef: string
  readonly nodes: readonly DiagramNodeDiff[]
  readonly removedNodes: readonly DiagramRemovedNode[]
  readonly lines: readonly DiagramDiffLine[]
  readonly addedLines: number
  readonly removedLines: number
}

export interface ArchGitContext {
  readonly available: boolean
  readonly repoRoot: string | null
  /** POSIX path from git repo root to `.arch` (e.g. `.arch` or `dsh-harness/.arch`). */
  readonly archGitPrefix: string | null
}

function toPosixPath(p: string): string {
  return sep === '\\' ? p.split(sep).join('/') : p
}

async function runGit(cwd: string, args: readonly string[], timeoutMs = 4000): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('git', [...args], {
      cwd,
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, LC_ALL: 'C' },
    })
    return stdout
  } catch {
    return null
  }
}

export async function resolveArchGitContext(archRoot: string): Promise<ArchGitContext> {
  const resolvedArchRoot = resolve(archRoot)
  let canonicalArchRoot = resolvedArchRoot
  try {
    canonicalArchRoot = await realpath(resolvedArchRoot)
  } catch {
    // Fallback to resolved path if archRoot does not exist yet.
  }

  const topOut = await runGit(canonicalArchRoot, ['rev-parse', '--show-toplevel'])
  if (topOut === null) {
    return { available: false, repoRoot: null, archGitPrefix: null }
  }
  let repoRoot = resolve(topOut.trim())
  try {
    repoRoot = await realpath(repoRoot)
  } catch {
    // Keep resolved repoRoot.
  }
  const rel = toPosixPath(relative(repoRoot, canonicalArchRoot))
  if (rel.startsWith('..')) {
    return { available: false, repoRoot: null, archGitPrefix: null }
  }
  return {
    available: true,
    repoRoot,
    archGitPrefix: rel === '' ? '.' : rel,
  }
}

/**
 * Read a `.mmd` file's content at `HEAD` (returns `null` if untracked, newly added, or not in Git).
 */
export async function readHeadDiagram(
  gitCtx: ArchGitContext,
  relativePath: string,
): Promise<string | null> {
  if (!gitCtx.available || gitCtx.repoRoot === null || gitCtx.archGitPrefix === null) {
    return null
  }
  const gitPath = gitCtx.archGitPrefix === '.'
    ? relativePath
    : `${gitCtx.archGitPrefix}/${relativePath}`
  return await runGit(gitCtx.repoRoot, ['show', `HEAD:${gitPath}`])
}

/**
 * Discover `.arch/`-relative `.mmd` files that are untracked (`added`) or dirty vs `HEAD` (`modified`).
 * Returns raw porcelain status before comment-stripping reconciliation.
 */
export async function listRawGitChangedDiagrams(
  gitCtx: ArchGitContext,
): Promise<Map<string, ArchGitFileStatus>> {
  const result = new Map<string, ArchGitFileStatus>()
  if (!gitCtx.available || gitCtx.repoRoot === null || gitCtx.archGitPrefix === null) {
    return result
  }

  const out = await runGit(gitCtx.repoRoot, [
    'status',
    '--porcelain=v1',
    '-uall',
    '--untracked-files=all',
    '--',
    gitCtx.archGitPrefix,
  ])
  if (out === null || out.trim().length === 0) return result

  const prefix = gitCtx.archGitPrefix === '.' ? '' : `${gitCtx.archGitPrefix}/`

  for (const rawLine of out.split(/\r?\n/)) {
    if (rawLine.length < 4) continue
    const xy = rawLine.slice(0, 2)
    let filePath = rawLine.slice(3).trim()
    // Handle renamed entries (`old -> new`).
    const arrowIdx = filePath.indexOf(' -> ')
    if (arrowIdx >= 0) filePath = filePath.slice(arrowIdx + 4).trim()
    // Strip optional quotes from git path quoting.
    if (filePath.startsWith('"') && filePath.endsWith('"')) {
      filePath = filePath.slice(1, -1)
    }
    const posix = toPosixPath(filePath)
    if (!posix.toLowerCase().endsWith('.mmd')) continue
    if (prefix.length > 0 && !posix.startsWith(prefix)) continue

    const archRel = prefix.length > 0 ? posix.slice(prefix.length) : posix
    if (archRel.length === 0) continue

    if (xy === '??' || xy[0] === 'A') {
      result.set(archRel, 'added')
    } else if (xy.includes('D') && !xy.includes('A') && !xy.includes('M')) {
      // Deleted files do not exist in the current tree.
      continue
    } else {
      result.set(archRel, 'modified')
    }
  }

  return result
}

// ---------------------------------------------------------------------------
// Structural Mermaid entity extractor (flowchart / class / state / sequence)
// ---------------------------------------------------------------------------

interface EntitySnapshot {
  readonly id: string
  readonly label: string
  readonly signature: string
}

function cleanMermaidLabel(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function detectDiagramFamily(stripped: string): 'flowchart' | 'class' | 'state' | 'sequence' | 'er' | 'other' {
  for (const line of stripped.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed.length === 0 || trimmed.startsWith('%%')) continue
    if (/^(?:flowchart|graph)\b/i.test(trimmed)) return 'flowchart'
    if (/^classDiagram\b/i.test(trimmed)) return 'class'
    if (/^stateDiagram(?:-v2)?\b/i.test(trimmed)) return 'state'
    if (/^sequenceDiagram\b/i.test(trimmed)) return 'sequence'
    if (/^erDiagram\b/i.test(trimmed)) return 'er'
    return 'other'
  }
  return 'other'
}

function upsertEntity(
  map: Map<string, EntitySnapshot>,
  id: string,
  label: string,
  signature?: string,
): void {
  const cleanId = id.trim()
  if (cleanId.length === 0) return
  const cleanLbl = cleanMermaidLabel(label) || cleanId
  const sig = (signature ?? cleanLbl).trim()
  const isBareRef = cleanLbl === cleanId && signature === undefined
  const existing = map.get(cleanId)
  if (existing === undefined) {
    map.set(cleanId, { id: cleanId, label: cleanLbl, signature: sig })
    return
  }
  // Never let a bare edge ID reference overwrite an already-extracted rich label or signature.
  if (isBareRef) return
  if (existing.label === existing.id && cleanLbl !== cleanId) {
    map.set(cleanId, { id: cleanId, label: cleanLbl, signature: sig })
  } else if (sig.length > existing.signature.length) {
    map.set(cleanId, { id: cleanId, label: cleanLbl, signature: sig })
  }
}

const FLOWCHART_KEYWORDS = new Set([
  'flowchart',
  'graph',
  'subgraph',
  'end',
  'direction',
  'style',
  'classDef',
  'class',
  'click',
  'linkStyle',
])

function extractFlowchartNodeDefs(line: string, map: Map<string, EntitySnapshot>): void {
  // Match node declarations with common Mermaid bracket shapes:
  // A["text"], A(["text"]), A[("text")], A(("text")), A{"text"}, A{{"text"}}, A("text"), A[/"text"/], A[["text"]]
  const shapePatterns: RegExp[] = [
    /\b([A-Za-z_][A-Za-z0-9_-]*)\s*\[\(([^)]*)\)\]/g,
    /\b([A-Za-z_][A-Za-z0-9_-]*)\s*\(\[([^\]]*)\]\)/g,
    /\b([A-Za-z_][A-Za-z0-9_-]*)\s*\(\(([^)]*)\)\)/g,
    /\b([A-Za-z_][A-Za-z0-9_-]*)\s*\[\[([^\]]*)\]\]/g,
    /\b([A-Za-z_][A-Za-z0-9_-]*)\s*\{\{([^}]*)\}\}/g,
    /\b([A-Za-z_][A-Za-z0-9_-]*)\s*\[\/([^/\]]*)\/\]/g,
    /\b([A-Za-z_][A-Za-z0-9_-]*)\s*\[([^\]]*)\]/g,
    /\b([A-Za-z_][A-Za-z0-9_-]*)\s*\{([^}]*)\}/g,
    /\b([A-Za-z_][A-Za-z0-9_-]*)\s*\(([^)]*)\)/g,
  ]

  for (const re of shapePatterns) {
    let m: RegExpExecArray | null
    while ((m = re.exec(line)) !== null) {
      const id = m[1]!
      if (FLOWCHART_KEYWORDS.has(id)) continue
      const label = m[2] ?? id
      upsertEntity(map, id, label)
    }
  }
}

function extractFlowchartEntities(stripped: string): Map<string, EntitySnapshot> {
  const map = new Map<string, EntitySnapshot>()
  for (const rawLine of stripped.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.length === 0 || line.startsWith('%%')) continue
    if (/^(?:flowchart|graph|direction|style|classDef|class|click|linkStyle|end)\b/i.test(line)) {
      continue
    }

    const sub = /^subgraph\s+([A-Za-z_][A-Za-z0-9_-]*)(?:\s*\[([^\]]*)\]|\s+"([^"]*)")?/i.exec(line)
    if (sub !== null) {
      const subId = sub[1]!
      const subLabel = sub[2] ?? sub[3] ?? subId
      upsertEntity(map, subId, subLabel, `subgraph:${cleanMermaidLabel(subLabel)}`)
      continue
    }

    extractFlowchartNodeDefs(line, map)

    // Also capture bare node IDs participating in edges (e.g. `A --> B`) when no bracket label exists.
    const edgeParts = line.split(/\s*(?:<-->|-->|-.->|==>|---|-\.-)\s*(?:\|[^|]*\|\s*)?/)
    if (edgeParts.length >= 2) {
      for (const part of edgeParts) {
        const bare = /^([A-Za-z_][A-Za-z0-9_-]*)\b/.exec(part.trim())
        if (bare !== null && !FLOWCHART_KEYWORDS.has(bare[1]!)) {
          upsertEntity(map, bare[1]!, bare[1]!)
        }
      }
    }
  }
  return map
}

function extractClassEntities(stripped: string): Map<string, EntitySnapshot> {
  const map = new Map<string, EntitySnapshot>()
  const lines = stripped.split(/\r?\n/)
  let activeClass: { id: string; body: string[] } | null = null

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (line.length === 0 || line.startsWith('%%')) continue

    if (activeClass !== null) {
      if (line === '}') {
        const bodyText = activeClass.body.join(' ; ')
        upsertEntity(
          map,
          activeClass.id,
          activeClass.id,
          bodyText.length > 0 ? `${activeClass.id} { ${bodyText} }` : activeClass.id,
        )
        activeClass = null
      } else {
        activeClass.body.push(line)
      }
      continue
    }

    const blockStart = /^class\s+([A-Za-z_][A-Za-z0-9_-]*)(?:\s*~[^~]*~)?(?:\s+"([^"]*)")?\s*\{/.exec(line)
    if (blockStart !== null) {
      activeClass = { id: blockStart[1]!, body: [] }
      if (line.endsWith('}')) {
        upsertEntity(map, activeClass.id, blockStart[2] ?? activeClass.id, activeClass.id)
        activeClass = null
      }
      continue
    }

    const single = /^class\s+([A-Za-z_][A-Za-z0-9_-]*)(?:\s+"([^"]*)")?/.exec(line)
    if (single !== null) {
      upsertEntity(map, single[1]!, single[2] ?? single[1]!)
      continue
    }

    const memberLine = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.+)$/.exec(line)
    if (memberLine !== null) {
      const prev = map.get(memberLine[1]!)
      const sig = prev ? `${prev.signature} ; ${memberLine[2]!}` : `${memberLine[1]!} : ${memberLine[2]!}`
      upsertEntity(map, memberLine[1]!, prev?.label ?? memberLine[1]!, sig)
    }
  }
  return map
}

function extractStateEntities(stripped: string): Map<string, EntitySnapshot> {
  const map = new Map<string, EntitySnapshot>()
  for (const rawLine of stripped.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.length === 0 || line.startsWith('%%')) continue
    if (/^(?:stateDiagram(?:-v2)?|direction|note|end\s+note|\}|style|classDef|class)\b/i.test(line)) {
      continue
    }

    const aliasState = /^state\s+"([^"]+)"\s+as\s+([A-Za-z_][A-Za-z0-9_-]*)/.exec(line)
    if (aliasState !== null) {
      upsertEntity(map, aliasState[2]!, aliasState[1]!)
      continue
    }

    const composite = /^state\s+([A-Za-z_][A-Za-z0-9_-]*)\s*\{/.exec(line)
    if (composite !== null) {
      upsertEntity(map, composite[1]!, composite[1]!)
      continue
    }

    const desc = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.+)$/.exec(line)
    if (desc !== null) {
      upsertEntity(map, desc[1]!, desc[2]!)
      continue
    }

    const trans = /^(\[\*\]|[A-Za-z_][A-Za-z0-9_-]*)\s*-->\s*(\[\*\]|[A-Za-z_][A-Za-z0-9_-]*)/.exec(line)
    if (trans !== null) {
      if (trans[1] !== '[*]') upsertEntity(map, trans[1]!, trans[1]!)
      if (trans[2] !== '[*]') upsertEntity(map, trans[2]!, trans[2]!)
    }
  }
  return map
}

function extractSequenceEntities(stripped: string): Map<string, EntitySnapshot> {
  const map = new Map<string, EntitySnapshot>()
  let stepIdx = 0

  for (const rawLine of stripped.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.length === 0 || line.startsWith('%%')) continue
    if (/^(?:sequenceDiagram|autonumber|activate|deactivate|Note|alt|else|opt|loop|par|and|critical|option|break|rect|end)\b/i.test(line)) {
      continue
    }

    const part = /^(?:participant|actor)\s+([A-Za-z_][A-Za-z0-9_-]*)(?:\s+as\s+(.+))?$/i.exec(line)
    if (part !== null) {
      upsertEntity(map, part[1]!, part[2] ?? part[1]!)
      continue
    }

    const msg = /^([A-Za-z_][A-Za-z0-9_-]*)\s*(?:->>|-->>|->|-->|-x|--x|-\)|--\))\s*[+-]?([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(line)
    if (msg !== null) {
      stepIdx += 1
      upsertEntity(map, msg[1]!, msg[1]!)
      upsertEntity(map, msg[2]!, msg[2]!)
      const stepText = cleanMermaidLabel(msg[3] ?? '')
      upsertEntity(map, `#${stepIdx}`, stepText || `#${stepIdx}`, `${msg[1]}->${msg[2]}:${stepText}`)
    }
  }
  return map
}

function extractErEntities(stripped: string): Map<string, EntitySnapshot> {
  const map = new Map<string, EntitySnapshot>()
  const lines = stripped.split(/\r?\n/)
  let activeEntity: { id: string; fields: string[] } | null = null

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (line.length === 0 || line.startsWith('%%')) continue
    if (/^(?:erDiagram|direction)\b/i.test(line)) continue

    if (activeEntity !== null) {
      if (line === '}') {
        const body = activeEntity.fields.join(' ; ')
        upsertEntity(
          map,
          activeEntity.id,
          activeEntity.id,
          body.length > 0 ? `${activeEntity.id} { ${body} }` : activeEntity.id,
        )
        activeEntity = null
      } else {
        activeEntity.fields.push(line.replace(/\s+/g, ' '))
      }
      continue
    }

    const blockStart = /^([A-Za-z_][A-Za-z0-9_-]*)\s*\{$/.exec(line)
    if (blockStart !== null) {
      activeEntity = { id: blockStart[1]!, fields: [] }
      continue
    }

    // Relationship line: `ENTITY_A ||--o{ ENTITY_B : "label"`
    const rel = /^([A-Za-z_][A-Za-z0-9_-]*)\s+[|}o][|o-]--[|o-][|{o]\s+([A-Za-z_][A-Za-z0-9_-]*)\s*:/.exec(line)
    if (rel !== null) {
      upsertEntity(map, rel[1]!, rel[1]!)
      upsertEntity(map, rel[2]!, rel[2]!)
    }
  }
  return map
}

export function extractMermaidEntities(mermaid: string): Map<string, EntitySnapshot> {
  const stripped = stripAnnotationLines(mermaid)
  const family = detectDiagramFamily(stripped)
  switch (family) {
    case 'flowchart':
      return extractFlowchartEntities(stripped)
    case 'class':
      return extractClassEntities(stripped)
    case 'state':
      return extractStateEntities(stripped)
    case 'sequence':
      return extractSequenceEntities(stripped)
    case 'er':
      return extractErEntities(stripped)
    default:
      return new Map()
  }
}

// ---------------------------------------------------------------------------
// Lightweight Myers / LCS line diff for the UI `Diff` tab (zero deps)
// ---------------------------------------------------------------------------

export function computeLineDiff(baseText: string, currentText: string): {
  readonly lines: readonly DiagramDiffLine[]
  readonly addedLines: number
  readonly removedLines: number
} {
  const a = baseText.length === 0 ? [] : baseText.split(/\r?\n/)
  const b = currentText.length === 0 ? [] : currentText.split(/\r?\n/)

  // Guard against giant pathological files; fallback to simple full replace if > 600 lines each.
  if (a.length * b.length > 360_000) {
    const fallback: DiagramDiffLine[] = [
      ...a.map((text, idx) => ({ type: 'del' as const, text, oldLine: idx + 1 })),
      ...b.map((text, idx) => ({ type: 'add' as const, text, newLine: idx + 1 })),
    ]
    return { lines: fallback, addedLines: b.length, removedLines: a.length }
  }

  const m = a.length
  const n = b.length
  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1))

  for (let i = m - 1; i >= 0; i -= 1) {
    const row = dp[i]!
    const nextRow = dp[i + 1]!
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        row[j] = nextRow[j + 1]! + 1
      } else {
        const down = nextRow[j]!
        const right = row[j + 1]!
        row[j] = down >= right ? down : right
      }
    }
  }

  const lines: DiagramDiffLine[] = []
  let i = 0
  let j = 0
  let addedLines = 0
  let removedLines = 0

  while (i < m && j < n) {
    if (a[i] === b[j]) {
      lines.push({ type: 'context', text: a[i]!, oldLine: i + 1, newLine: j + 1 })
      i += 1
      j += 1
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      lines.push({ type: 'del', text: a[i]!, oldLine: i + 1 })
      removedLines += 1
      i += 1
    } else {
      lines.push({ type: 'add', text: b[j]!, newLine: j + 1 })
      addedLines += 1
      j += 1
    }
  }
  while (i < m) {
    lines.push({ type: 'del', text: a[i]!, oldLine: i + 1 })
    removedLines += 1
    i += 1
  }
  while (j < n) {
    lines.push({ type: 'add', text: b[j]!, newLine: j + 1 })
    addedLines += 1
    j += 1
  }

  return { lines, addedLines, removedLines }
}

/**
 * Compute structural + line-level diff between `baseMermaid` (e.g. `HEAD`, or `null` for brand-new files)
 * and `currentMermaid`, ignoring `%% @review` / `%% @reply` comments.
 */
export function computeDiagramDiff(
  baseMermaid: string | null,
  currentMermaid: string,
  baseRef = 'HEAD',
): DiagramDiff {
  const currentBody = stripAnnotationLines(currentMermaid)

  if (baseMermaid === null) {
    const currentEntities = extractMermaidEntities(currentBody)
    const nodes: DiagramNodeDiff[] = Array.from(currentEntities.values()).map(entity => ({
      id: entity.id,
      status: 'added',
      afterLabel: entity.label,
    }))
    const lineDiff = computeLineDiff('', currentBody)
    return {
      fileStatus: 'added',
      baseRef,
      nodes,
      removedNodes: [],
      ...lineDiff,
    }
  }

  const baseBody = stripAnnotationLines(baseMermaid)
  if (baseBody === currentBody) {
    return {
      fileStatus: 'unchanged',
      baseRef,
      nodes: [],
      removedNodes: [],
      lines: [],
      addedLines: 0,
      removedLines: 0,
    }
  }

  const baseEntities = extractMermaidEntities(baseBody)
  const currentEntities = extractMermaidEntities(currentBody)

  const nodes: DiagramNodeDiff[] = []
  const removedNodes: DiagramRemovedNode[] = []

  for (const [id, cur] of currentEntities) {
    const prev = baseEntities.get(id)
    if (prev === undefined) {
      nodes.push({ id, status: 'added', afterLabel: cur.label })
    } else if (prev.signature !== cur.signature || prev.label !== cur.label) {
      nodes.push({
        id,
        status: 'modified',
        beforeLabel: prev.label,
        afterLabel: cur.label,
      })
    }
  }

  for (const [id, prev] of baseEntities) {
    if (!currentEntities.has(id)) {
      removedNodes.push({ id, label: prev.label })
    }
  }

  const lineDiff = computeLineDiff(baseBody, currentBody)
  return {
    fileStatus: 'modified',
    baseRef,
    nodes,
    removedNodes,
    ...lineDiff,
  }
}

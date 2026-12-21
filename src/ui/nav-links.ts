/**
 * Pure `.arch/` diagram link resolution & implicit path detection for `ArchWebView`.
 * Supports standard Mermaid `click Node "./target.mmd"` links (relative, root-relative,
 * directory targets, and optional `.mmd` suffix) plus safe detection of explicit
 * `.arch/` path references in diagrams where Mermaid has no native `click` syntax
 * (e.g., `sequenceDiagram` / `stateDiagram-v2`).
 * @module dsh-harness-arch-model-bundle/ui/nav-links
 */

import type { ArchTree, TreeNode } from './types.ts'

export type ResolvedDiagramLink =
  | { readonly kind: 'diagram'; readonly path: string }
  | { readonly kind: 'external'; readonly url: string }
  | { readonly kind: 'missing'; readonly rawHref: string }

function normalizePosix(raw: string): string {
  const parts = raw.replace(/\\/g, '/').split('/')
  const stack: string[] = []
  for (const part of parts) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (stack.length > 0) stack.pop()
      continue
    }
    stack.push(part)
  }
  return stack.join('/')
}

function dirnamePosix(path: string): string {
  const idx = path.lastIndexOf('/')
  return idx === -1 ? '' : path.slice(0, idx)
}

function indexTree(nodes: readonly TreeNode[]): {
  diagrams: Set<string>
  dirs: Map<string, readonly TreeNode[]>
} {
  const diagrams = new Set<string>()
  const dirs = new Map<string, readonly TreeNode[]>()
  const visit = (items: readonly TreeNode[]): void => {
    for (const node of items) {
      if (node.type === 'DIAGRAM') {
        diagrams.add(node.path)
      } else {
        dirs.set(node.path, node.children)
        visit(node.children)
      }
    }
  }
  visit(nodes)
  return { diagrams, dirs }
}

function pickEntryDiagramInDir(children: readonly TreeNode[]): string | null {
  const directDiagrams = children.filter(n => n.type === 'DIAGRAM')
  const preferredNames = ['context.mmd', 'overview.mmd', 'domain.mmd', 'flow.mmd']
  for (const name of preferredNames) {
    const found = directDiagrams.find(d => d.name.toLowerCase() === name)
    if (found !== undefined) return found.path
  }
  if (directDiagrams.length > 0) return directDiagrams[0]!.path

  // Fall back to first non-impl descendant diagram, then any descendant.
  const queue: TreeNode[] = [...children]
  let firstAny: string | null = null
  while (queue.length > 0) {
    const cur = queue.shift()!
    if (cur.type === 'DIAGRAM') {
      if (firstAny === null) firstAny = cur.path
      if (!cur.path.split('/').some(seg => seg.toLowerCase() === 'impl')) {
        return cur.path
      }
    } else {
      queue.push(...cur.children)
    }
  }
  return firstAny
}

function matchCandidatePath(
  candidate: string,
  diagrams: ReadonlySet<string>,
  dirs: ReadonlyMap<string, readonly TreeNode[]>,
): string | null {
  const clean = normalizePosix(candidate)
  if (clean.length === 0) return null
  if (diagrams.has(clean)) return clean
  if (!clean.endsWith('.mmd') && diagrams.has(`${clean}.mmd`)) {
    return `${clean}.mmd`
  }
  const dirChildren = dirs.get(clean)
  if (dirChildren !== undefined) {
    return pickEntryDiagramInDir(dirChildren)
  }
  return null
}

/**
 * Resolve a clicked `href` from a Mermaid SVG against the current diagram and `.arch/` tree.
 */
export function resolveDiagramLink(
  rawHref: string,
  currentPath: string | null,
  tree: ArchTree | null,
): ResolvedDiagramLink {
  const trimmed = rawHref.trim()
  if (trimmed.length === 0) {
    return { kind: 'missing', rawHref }
  }
  if (/^(?:https?:|mailto:)/i.test(trimmed)) {
    return { kind: 'external', url: trimmed }
  }
  if (tree === null) {
    return { kind: 'missing', rawHref }
  }

  // Strip optional query/hash fragments and leading `.arch/` prefix if written by an author.
  const withoutFrag = trimmed.split(/[?#]/, 1)[0] ?? ''
  const stripped = withoutFrag
    .replace(/^\.arch\//i, '')
    .replace(/^\/\.arch\//i, '')

  const { diagrams, dirs } = indexTree(tree.nodes)

  // Handle root directory reference (`/` or `.arch/`).
  if (stripped === '' || stripped === '/' || stripped === '.') {
    const rootEntry = pickEntryDiagramInDir(tree.nodes)
    return rootEntry !== null
      ? { kind: 'diagram', path: rootEntry }
      : { kind: 'missing', rawHref }
  }

  const currentDir = currentPath !== null ? dirnamePosix(currentPath) : ''
  const candidates: string[] = []

  if (stripped.startsWith('./') || stripped.startsWith('../')) {
    candidates.push(currentDir.length > 0 ? `${currentDir}/${stripped}` : stripped)
  } else if (stripped.startsWith('/')) {
    candidates.push(stripped.slice(1))
  } else {
    // Unprefixed path: try relative to current diagram's directory first (e.g. `impl/seq-foo`),
    // then relative to `.arch/` root (e.g. `agent-team/context.mmd`).
    if (currentDir.length > 0) {
      candidates.push(`${currentDir}/${stripped}`)
    }
    candidates.push(stripped)
  }

  for (const cand of candidates) {
    const hit = matchCandidatePath(cand, diagrams, dirs)
    if (hit !== null) {
      return { kind: 'diagram', path: hit }
    }
  }

  return { kind: 'missing', rawHref }
}

/**
 * Return every ancestor directory path for a diagram path so collapsed directories
 * (including `impl/`) can be auto-expanded on navigation.
 * Example: `'agent-team/impl/seq-cleanup.mmd'` -> `['agent-team', 'agent-team/impl']`.
 */
export function ancestorDirs(diagramPath: string): string[] {
  const parts = diagramPath.split('/')
  if (parts.length <= 1) return []
  const result: string[] = []
  for (let i = 1; i < parts.length; i++) {
    result.push(parts.slice(0, i).join('/'))
  }
  return result
}

const PATH_TOKEN_RE = /(?:(?:\.\.?\/)?[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.-]+)+\/?|[A-Za-z0-9_-]+\.mmd|[A-Za-z0-9_-]+\/)/g
const CUE_BARE_TOKEN_RE = /(?:见|详见|跳转|->|→|↗)\s*([A-Za-z0-9_-]{3,})/g

/**
 * Safely detect an unambiguous reference to an existing `.arch/` diagram inside
 * free-form SVG text (for `sequenceDiagram` / `stateDiagram-v2` and legacy diagrams
 * without explicit Mermaid `click` links). Only resolves tokens that match a real
 * diagram/directory in `tree` and differ from `currentPath`.
 */
export function findImplicitDiagramTarget(
  text: string,
  currentPath: string | null,
  tree: ArchTree | null,
): string | null {
  if (tree === null) return null
  const normalized = text.trim()
  if (normalized.length === 0) return null

  const seen = new Set<string>()
  const tryToken = (token: string): string | null => {
    const clean = token.replace(/[),.;:，。；：）\]」]+$/u, '')
    if (clean.length === 0 || seen.has(clean)) return null
    seen.add(clean)
    const resolved = resolveDiagramLink(clean, currentPath, tree)
    if (resolved.kind === 'diagram' && resolved.path !== currentPath) {
      return resolved.path
    }
    return null
  }

  for (const match of normalized.matchAll(PATH_TOKEN_RE)) {
    const hit = tryToken(match[0])
    if (hit !== null) return hit
  }

  for (const match of normalized.matchAll(CUE_BARE_TOKEN_RE)) {
    const bare = match[1]
    if (bare !== undefined) {
      const hit = tryToken(bare)
      if (hit !== null) return hit
    }
  }

  return null
}

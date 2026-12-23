/**
 * Shared view-only constants and formatting helpers used by the physically
 * split `ArchWebView` component boundaries.
 * @module dsh-harness-arch-model-bundle/ui/view-helpers
 */

import { isImplDir } from './board-state.ts'
import type {
  ArchAnnotationKind,
  DiagramKind,
  TreeNode,
} from './types.ts'
import css from './ArchWebView.module.css'

export const MIN_ZOOM = 0.25
export const MAX_ZOOM = 3
export const ZOOM_STEP = 0.15
export const FIT_MIN_ZOOM = 0.35

export const ANNOTATION_KINDS: readonly ArchAnnotationKind[] = [
  'proposal',
  'impl',
  'question',
  'design',
  'commonality',
  'accidental',
  'drift',
]

export function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100))
}

export function collectScopeChoices(nodes: readonly TreeNode[], currentPath: string | null): readonly string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const push = (val: string): void => {
    if (val.length > 0 && !seen.has(val)) {
      seen.add(val)
      out.push(val)
    }
  }
  if (currentPath !== null) {
    const parts = currentPath.split('/')
    if (parts.length > 1) push(parts[0]!)
    push(currentPath)
  }
  for (const node of nodes) {
    if (node.type === 'DIR' && !isImplDir(node)) {
      push(node.path)
    }
  }
  return out
}

export function defaultScopeForPath(currentPath: string | null, nodes: readonly TreeNode[]): readonly string[] {
  if (currentPath !== null) {
    const parts = currentPath.split('/')
    if (parts.length > 1) return [parts[0]!]
    return [currentPath]
  }
  const firstDir = nodes.find(n => n.type === 'DIR' && !isImplDir(n))
  return firstDir !== undefined ? [firstDir.path] : []
}

export function kindMeta(kind: DiagramKind | undefined): { label: string; className: string } {
  switch (kind) {
    case 'OVERVIEW':
      return { label: 'CTX', className: css.kindOverview ?? '' }
    case 'DOMAIN':
      return { label: 'DOM', className: css.kindDomain ?? '' }
    case 'FLOW':
      return { label: 'FLOW', className: css.kindFlow ?? '' }
    case 'SEQUENCE':
      return { label: 'SEQ', className: css.kindSequence ?? '' }
    case 'STATE':
      return { label: 'STA', className: css.kindState ?? '' }
    case 'CLASS':
      return { label: 'CLS', className: css.kindClass ?? '' }
    case 'DATA':
      return { label: 'DATA', className: css.kindData ?? '' }
    default:
      return { label: 'MMD', className: '' }
  }
}

export function annotationKindClass(kind: ArchAnnotationKind): string {
  switch (kind) {
    case 'proposal':
      return css.annKindProposal ?? ''
    case 'impl':
      return css.annKindImpl ?? ''
    case 'drift':
      return css.annKindDrift ?? ''
    case 'commonality':
      return css.annKindCommonality ?? ''
    case 'accidental':
      return css.annKindAccidental ?? ''
    case 'question':
      return css.annKindQuestion ?? ''
    case 'design':
    default:
      return css.annKindDesign ?? ''
  }
}

export function formatAuthorBadge(
  author: string,
  labels: {
    readonly human: string
    readonly ai: string
  },
): {
  readonly label: string
  readonly isHuman: boolean
} {
  const lower = author.toLowerCase()
  if (lower === 'human' || lower === 'user') {
    return { label: labels.human, isHuman: true }
  }
  if (lower === 'ai') {
    return { label: labels.ai, isHuman: false }
  }
  if (lower.startsWith('ai:')) {
    const role = author.slice(3).trim()
    return { label: role.length > 0 ? `${labels.ai} · ${role}` : labels.ai, isHuman: false }
  }
  return { label: author, isHuman: false }
}

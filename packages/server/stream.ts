import type { TreeNode, DiagramKind } from '../../src/dto/view.ts'
import type { Tree } from '../contracts/view.ts'
import type { LiveFramePayload } from '../../src/dto/stream.ts'
import type { Problem } from '../contracts/index.ts'
import type { Workspace } from '../core/paths.ts'

type Node = Omit<TreeNode, 'openAnnotations' | 'children'> & { openAnnotations: number; children: Node[] }
export function selection(
  ws: Workspace,
  type: 'ready' | 'changed',
  proposalId: string | null,
  data: Tree,
): LiveFramePayload {
  const nodes: Node[] = []
  const groups = new Map<string, Node>()
  for (const diagram of data.diagrams) {
    let parent = nodes,
      prefix = ''
    const parts = diagram.path.split('/')
    const name = parts.pop()!
    for (const part of parts) {
      prefix += part + '/'
      let item = groups.get(prefix)
      if (!item) {
        item = { name: part, path: prefix.slice(0, -1), type: 'DIR', openAnnotations: 0, children: [] }
        parent.push(item)
        groups.set(prefix, item)
      }
      item.openAnnotations += diagram.open
      parent = item.children
    }
    parent.push({
      name,
      path: diagram.path,
      type: 'DIAGRAM',
      kind: diagram.kind as DiagramKind,
      openAnnotations: diagram.open,
      children: [],
    })
  }
  return {
    type,
    proposalId,
    timestamp: Date.now(),
    error: null,
    candidateInvalid: false,
    candidateCleared: false,
    tree: { rootDir: ws.archRoot, proposalId: proposalId ?? undefined, nodes },
  }
}
export function notice(proposalId: string | null, error?: Problem): LiveFramePayload {
  const envelope = {
    proposalId,
    timestamp: Date.now(),
    tree: null,
    candidateInvalid: error?.code === 'CANDIDATE_INVALID' && error.status !== 404,
    candidateCleared: error?.code === 'CANDIDATE_INVALID' && error.status === 404,
  }
  if (!error) return { ...envelope, type: 'heartbeat', error: null }
  return {
    ...envelope,
    type: 'error',
    error: {
      code: error.status === 404 ? 'not-found' : error.status === 400 ? 'bad-request' : 'read-failed',
      message: error.message,
    },
  }
}

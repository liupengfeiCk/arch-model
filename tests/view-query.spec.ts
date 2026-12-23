import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ArchAmbiguityError,
  ArchModelService,
  ArchNoWorkspaceError,
  ArchNotFoundError,
  ArchPathError,
  ProposalMetadataError,
  ProposalOverlay,
  ViewQuery,
  WorkspaceStore,
  type ArchTree,
  type Diagram,
} from '../src/index.ts'
import { countOpenAnnotations, parseAnnotations } from '../src/annotations.ts'
import { dispatchArchModelRpc, handleArchModelEventsRequest } from '../src/wire/index.ts'

const CANDIDATE_META = [
  'title: 推荐方案 · 单一真相源收敛',
  'status: draft',
  'strategy: model-shift',
  'scope:',
  '  - team',
  'summary: 用单一真相源替换双写缓存',
  'complexity:',
  '  eliminatedAccidental:',
  '    - 消除双写预检',
  '  localizedEssential:',
  '    - 写冲突收敛进 Store',
  '  newAbstractions: []',
  'edgeDecisions:',
  '  - id: e1',
  '    diagram: team/flow.mmd',
  '    targets: [Legacy]',
  '    rule: 兼容 v1 旧格式',
  '    cost: 两段降级分支',
  '    verdict: pending',
  'deletedDiagrams:',
  '  - team/impl/seq-sweeper.mmd',
  '',
].join('\n')

async function setupSparseProposal(
  workspace: string,
  id: string,
  meta: string = CANDIDATE_META,
): Promise<{ readonly rootDir: string; readonly proposalDir: string }> {
  const rootDir = join(workspace, '.arch')
  const proposalDir = join(rootDir, '.evolve', id)
  await mkdir(join(rootDir, 'team', 'impl'), { recursive: true })
  await writeFile(
    join(rootDir, 'context.mmd'),
    'flowchart TD\n  Team["团队域"] --> Store["存储"]\n',
  )
  await writeFile(
    join(rootDir, 'team', 'flow.mmd'),
    'flowchart TD\n  Entry["入口"] --> Legacy["兼容旧格式"]\n',
  )
  await writeFile(
    join(rootDir, 'team', 'impl', 'seq-sweeper.mmd'),
    'sequenceDiagram\n  Sweeper->>Store: 清扫\n',
  )
  await mkdir(join(proposalDir, 'team'), { recursive: true })
  await writeFile(join(proposalDir, 'proposal.yml'), meta)
  await writeFile(
    join(proposalDir, 'team', 'flow.mmd'),
    'flowchart TD\n  Entry["入口"] --> SingleStore["单一真相源"]\n'
      + '%% @review id=r1 author=human kind=question status=open targets=SingleStore | 确认单一真相源\n',
  )
  await writeFile(
    join(proposalDir, 'team', 'domain.mmd'),
    'classDiagram\n  class StateStore\n',
  )
  return { rootDir, proposalDir }
}

function diagramPaths(nodes: readonly { path: string; type: string; children: readonly unknown[] }[]): string[] {
  const paths: string[] = []
  const visit = (items: readonly { path: string; type: string; children: readonly unknown[] }[]): void => {
    for (const node of items) {
      if (node.type === 'DIAGRAM') paths.push(node.path)
      else visit(node.children as readonly { path: string; type: string; children: readonly unknown[] }[])
    }
  }
  visit(nodes)
  return paths
}

describe('ViewQuery', () => {
  let workspace: string
  let ctx: Context
  let store: WorkspaceStore
  let overlay: ProposalOverlay
  let query: ViewQuery

  beforeEach(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'dsh-arch-view-query-'))
    ctx = new Context()
    store = new WorkspaceStore(ctx)
    overlay = new ProposalOverlay(store)
    query = new ViewQuery(store, overlay)
  })

  afterEach(async () => {
    store.dispose()
    await ctx.fiber.dispose()
    await rm(workspace, { recursive: true, force: true })
  })

  it('projects a directory-first formal tree with open counts and round-trips exact diagram paths', async () => {
    const archRoot = join(workspace, '.arch')
    await mkdir(join(archRoot, 'impl'), { recursive: true })
    await mkdir(join(archRoot, 'core'), { recursive: true })
    await writeFile(
      join(archRoot, 'context.mmd'),
      'flowchart TD\n  A --> B\n%% @review id=c1 author=human kind=question status=open targets=A | 根问题\n',
    )
    await writeFile(join(archRoot, 'core', 'domain.mmd'), 'classDiagram\n  class Policy\n')
    await writeFile(join(archRoot, 'impl', 'seq-read.mmd'), 'sequenceDiagram\n  A->>B: read\n')
    await writeFile(
      join(archRoot, 'impl', 'flow-step.mmd'),
      'flowchart TD\n  S --> T\n%% @review id=f1 author=human kind=impl status=open targets=S | 步骤\n',
    )
    await writeFile(join(archRoot, '.hidden.mmd'), 'flowchart TD\n  Hidden --> Ignored\n')
    await writeFile(join(archRoot, 'notes.txt'), 'not a diagram')
    await symlink(join(archRoot, 'context.mmd'), join(archRoot, 'link.mmd'))

    const tree = await query.getTree({ workspaceRoot: workspace })
    expect(tree.rootDir).toBe(archRoot)
    expect(tree.nodes.map(node => node.name)).toEqual(['core', 'impl', 'context.mmd'])
    expect(tree.nodes.find(node => node.name === 'core')?.children[0]).toMatchObject({
      name: 'domain.mmd',
      path: 'core/domain.mmd',
      type: 'DIAGRAM',
      kind: 'DOMAIN',
    })

    const impl = tree.nodes.find(node => node.name === 'impl')
    expect(impl).toMatchObject({
      path: 'impl',
      type: 'DIR',
      openAnnotations: 1,
    })
    expect(impl?.children.map(node => node.name)).toEqual(['flow-step.mmd', 'seq-read.mmd'])
    expect(impl?.children[0]).toMatchObject({
      path: 'impl/flow-step.mmd',
      kind: 'FLOW',
      openAnnotations: 1,
    })
    const contextLeaf = tree.nodes.find(node => node.name === 'context.mmd')
    expect(contextLeaf).toMatchObject({
      path: 'context.mmd',
      kind: 'OVERVIEW',
      openAnnotations: 1,
    })
    expect(tree.nodes.some(node => node.name === 'link.mmd' || node.name === '.hidden.mmd')).toBe(false)
    expect(tree.gitAvailable).toBeUndefined()
    expect(tree.changedCount).toBeUndefined()

    // Every projected tree leaf path is an exact native-click read target, not
    // a suffix/implicit/free-text path that the query layer resolves for UI.
    const paths = diagramPaths(tree.nodes)
    expect(paths).toEqual(['core/domain.mmd', 'impl/flow-step.mmd', 'impl/seq-read.mmd', 'context.mmd'])
    for (const path of paths) {
      const diagram = await query.readDiagram({ workspaceRoot: workspace }, path)
      expect(diagram.path).toBe(path)
    }

    const diagram = await query.readDiagram({ workspaceRoot: workspace }, '.arch/impl/flow-step.mmd')
    expect(diagram).toMatchObject({
      path: 'impl/flow-step.mmd',
      kind: 'FLOW',
      mermaid: 'flowchart TD\n  S --> T\n%% @review id=f1 author=human kind=impl status=open targets=S | 步骤\n',
    })
    expect(diagram.annotations).toHaveLength(1)
    expect(diagram.annotations[0]?.id).toBe('f1')
    expect(diagram.diff).toBeUndefined()

    // Query reads exact `.mmd` paths only; suffix completion stays out of the
    // server query boundary.
    await expect(query.readDiagram({ workspaceRoot: workspace }, 'impl/flow-step'))
      .rejects.toBeInstanceOf(ArchPathError)
  })

  it('returns an empty tree for a missing modeling root and propagates root/path/no-workspace failures', async () => {
    const missingRoot = await query.getTree({ workspaceRoot: workspace })
    expect(missingRoot).toEqual({ rootDir: join(workspace, '.arch'), nodes: [] })
    const missingWithProposal = await query.getTree({ workspaceRoot: workspace }, 'missing-plan')
    expect(missingWithProposal).toEqual({
      rootDir: join(workspace, '.arch'),
      nodes: [],
      candidateInvalid: true,
    })
    await expect(query.readDiagram({ workspaceRoot: workspace }, 'context.mmd'))
      .rejects.toBeInstanceOf(ArchNotFoundError)

    await mkdir(join(workspace, '.arch'), { recursive: true })
    await writeFile(join(workspace, '.arch', 'context.mmd'), 'flowchart TD\n  A --> B\n')

    await expect(query.getTree({ sessionId: 'missing-session' }))
      .rejects.toBeInstanceOf(ArchNoWorkspaceError)
    await expect(query.readDiagram({ sessionId: 'missing-session' }, 'context.mmd'))
      .rejects.toBeInstanceOf(ArchNoWorkspaceError)
    await expect(query.readDiagram({ workspaceRoot: workspace }, '../escape.mmd'))
      .rejects.toBeInstanceOf(ArchPathError)
    await expect(query.readDiagram({ workspaceRoot: workspace }, 'missing.mmd'))
      .rejects.toBeInstanceOf(ArchNotFoundError)

    await rm(join(workspace, '.arch'), { recursive: true, force: true })
    await mkdir(join(workspace, 'a', '.arch'), { recursive: true })
    await mkdir(join(workspace, 'b', '.arch'), { recursive: true })
    await expect(query.getTree({ workspaceRoot: workspace }))
      .rejects.toBeInstanceOf(ArchAmbiguityError)
    await expect(query.readDiagram({ workspaceRoot: workspace }, 'context.mmd'))
      .rejects.toBeInstanceOf(ArchAmbiguityError)
  })

  it('keeps candidate validation, summary and selection markers on a missing root', async () => {
    const summary = {
      id: 'plan-rootless',
      title: 'rootless candidate',
      status: 'draft' as const,
      strategy: 'localize' as const,
      scope: [],
      summary: '',
      complexity: { eliminatedAccidental: [], localizedEssential: [], newAbstractions: [] },
      edgeDecisions: [],
      deletedDiagrams: [],
      modifiedDiagrams: ['context.mmd'],
      addedDiagrams: [],
      openAnnotations: 0,
      addedNodes: 1,
      removedNodes: 2,
    }
    const rootlessOverlay = {
      async listProposals() {
        return [summary]
      },
      async readTreeState(_rootDir: string, proposalId: string) {
        return {
          selected: 'candidate' as const,
          proposalId,
          summary,
          files: ['context.mmd'],
          contents: new Map([['context.mmd', 'flowchart TD\n  A --> B\n']]),
          statuses: new Map(),
        }
      },
    } as unknown as ProposalOverlay
    const rootlessQuery = new ViewQuery(store, rootlessOverlay)
    const tree = await rootlessQuery.getTree({ workspaceRoot: workspace }, 'plan-rootless')
    expect(tree).toEqual({
      rootDir: join(workspace, '.arch'),
      nodes: [],
      proposalId: 'plan-rootless',
      proposals: [summary],
    })
  })

  it('projects sparse candidate tree/diagram statuses, differences, annotations and proposals', async () => {
    const { rootDir } = await setupSparseProposal(workspace, 'plan-single-sot')

    const formalTree = await query.getTree({ workspaceRoot: workspace })
    expect(formalTree.proposals?.map(item => item.id)).toEqual(['plan-single-sot'])
    expect(formalTree.proposalId).toBeUndefined()
    expect(formalTree.nodes.map(node => node.name)).toEqual(['team', 'context.mmd'])

    const candidateTree = await query.getTree({ workspaceRoot: workspace }, 'plan-single-sot')
    expect(candidateTree.proposalId).toBe('plan-single-sot')
    expect(candidateTree.changedCount).toBe(3)
    expect(candidateTree.proposals?.map(item => item.id)).toEqual(['plan-single-sot'])
    expect(candidateTree.proposals?.[0]?.openAnnotations).toBe(1)

    const team = candidateTree.nodes.find(node => node.name === 'team')
    expect(team).toMatchObject({
      type: 'DIR',
      changedCount: 3,
      openAnnotations: 1,
    })
    expect(team?.children.map(node => node.name)).toEqual(['impl', 'domain.mmd', 'flow.mmd'])
    expect(team?.children.find(node => node.name === 'domain.mmd')).toMatchObject({
      path: 'team/domain.mmd',
      kind: 'DOMAIN',
      proposalStatus: 'added',
    })
    expect(team?.children.find(node => node.name === 'flow.mmd')).toMatchObject({
      path: 'team/flow.mmd',
      kind: 'FLOW',
      proposalStatus: 'modified',
      openAnnotations: 1,
    })
    expect(team?.children.find(node => node.name === 'impl')?.children[0]).toMatchObject({
      path: 'team/impl/seq-sweeper.mmd',
      proposalStatus: 'deleted',
    })

    const candidateFlow = await query.readDiagram(
      { workspaceRoot: workspace },
      'team/flow.mmd',
      'plan-single-sot',
    )
    expect(candidateFlow).toMatchObject({
      path: 'team/flow.mmd',
      kind: 'FLOW',
      proposalId: 'plan-single-sot',
      proposalStatus: 'modified',
    })
    expect(candidateFlow.mermaid).toContain('SingleStore')
    expect(candidateFlow.annotations).toHaveLength(1)
    expect(candidateFlow.annotations[0]?.id).toBe('r1')
    expect(candidateFlow.diff?.fileStatus).toBe('modified')

    const unchanged = await query.readDiagram(
      { workspaceRoot: workspace },
      'context.mmd',
      'plan-single-sot',
    )
    expect(unchanged.proposalId).toBe('plan-single-sot')
    expect(unchanged.proposalStatus).toBe('unchanged')
    expect(unchanged.diff).toBeUndefined()
    expect(unchanged.mermaid).toContain('Team["团队域"]')

    const deleted = await query.readDiagram(
      { workspaceRoot: workspace },
      'team/impl/seq-sweeper.mmd',
      'plan-single-sot',
    )
    expect(deleted.proposalStatus).toBe('deleted')
    expect(deleted.mermaid).toContain('Sweeper')
    expect(deleted.diff).toBeUndefined()

    await expect(query.readDiagram(
      { workspaceRoot: workspace },
      'team/missing.mmd',
      'plan-single-sot',
    )).rejects.toBeInstanceOf(ArchNotFoundError)
    expect(rootDir).toBe(join(workspace, '.arch'))
  })

  it('projects invalid and cleared candidate fallback flags against formal diagrams', async () => {
    const { proposalDir } = await setupSparseProposal(workspace, 'plan-single-sot')

    const invalidTree = await query.getTree({ workspaceRoot: workspace }, 'missing-plan')
    expect(invalidTree.candidateInvalid).toBe(true)
    expect(invalidTree.candidateCleared).toBeUndefined()
    expect(invalidTree.proposalId).toBeUndefined()
    expect(invalidTree.nodes.map(node => node.name)).toEqual(['team', 'context.mmd'])
    expect(invalidTree.proposals?.map(item => item.id)).toEqual(['plan-single-sot'])

    const invalidDiagram = await query.readDiagram(
      { workspaceRoot: workspace },
      'team/flow.mmd',
      'missing-plan',
    )
    expect(invalidDiagram.candidateInvalid).toBe(true)
    expect(invalidDiagram.candidateCleared).toBeUndefined()
    expect(invalidDiagram.proposalId).toBeUndefined()
    expect(invalidDiagram.mermaid).toContain('Legacy')

    if (process.getuid?.() !== 0) {
      const overlayFlow = join(proposalDir, 'team', 'flow.mmd')
      await chmod(overlayFlow, 0)
      try {
        const clearedTree = await query.getTree({ workspaceRoot: workspace }, 'plan-single-sot')
        expect(clearedTree.candidateCleared).toBe(true)
        expect(clearedTree.candidateInvalid).toBeUndefined()
        expect(clearedTree.proposalId).toBeUndefined()
        expect(clearedTree.nodes.map(node => node.name)).toEqual(['team', 'context.mmd'])
        expect(clearedTree.proposals).toBeUndefined()

        const clearedDiagram = await query.readDiagram(
          { workspaceRoot: workspace },
          'team/flow.mmd',
          'plan-single-sot',
        )
        expect(clearedDiagram.candidateCleared).toBe(true)
        expect(clearedDiagram.candidateInvalid).toBeUndefined()
        expect(clearedDiagram.proposalId).toBeUndefined()
        expect(clearedDiagram.mermaid).toContain('Legacy')
      } finally {
        await chmod(overlayFlow, 0o644)
      }
    }
  })

  it('propagates read failures from formal tree/diagram targets', async () => {
    if (process.getuid?.() === 0) return
    const archRoot = join(workspace, '.arch')
    await mkdir(archRoot, { recursive: true })
    const context = join(archRoot, 'context.mmd')
    await writeFile(context, 'flowchart TD\n  A --> B\n')
    await chmod(context, 0)
    try {
      await expect(query.getTree({ workspaceRoot: workspace })).rejects.toThrow()
      await expect(query.readDiagram({ workspaceRoot: workspace }, 'context.mmd')).rejects.toThrow()
    } finally {
      await chmod(context, 0o644)
    }
  })

  it('propagates malformed candidate metadata and reads annotations through the injected review port', async () => {
    const { rootDir } = await setupSparseProposal(workspace, 'bad-meta', 'title: bad\nstatus: bogus\n')
    await expect(query.getTree({ workspaceRoot: workspace })).rejects.toBeInstanceOf(ProposalMetadataError)
    await expect(query.readDiagram(
      { workspaceRoot: workspace },
      'team/flow.mmd',
      'bad-meta',
    )).rejects.toBeInstanceOf(ProposalMetadataError)
    await rm(join(rootDir, '.evolve'), { recursive: true, force: true })

    await setupSparseProposal(workspace, 'plan-port')
    let countCalls = 0
    let parseCalls = 0
    const injected = new ViewQuery(store, overlay, {
      countOpen: (mermaid) => {
        countCalls += 1
        return countOpenAnnotations(mermaid)
      },
      readAnnotations: (mermaid) => {
        parseCalls += 1
        return parseAnnotations(mermaid)
      },
    })
    const tree = await injected.getTree({ workspaceRoot: workspace }, 'plan-port')
    expect(tree.changedCount).toBe(3)
    expect(countCalls).toBeGreaterThan(0)
    const diagram = await injected.readDiagram({ workspaceRoot: workspace }, 'team/flow.mmd', 'plan-port')
    expect(diagram.annotations).toHaveLength(1)
    expect(parseCalls).toBeGreaterThan(0)
  })

  it('serves wire query endpoints through RequestBoundary and the shared ViewQuery', async () => {
    await setupSparseProposal(workspace, 'plan-wire')
    const service = new ArchModelService(ctx)

    const tree = await dispatchArchModelRpc(ctx, service, 'getTree', {
      workspaceRoot: workspace,
      proposalId: 'plan-wire',
    })
    expect(tree.ok).toBe(true)
    if (tree.ok) {
      expect((tree.value as ArchTree).proposalId).toBe('plan-wire')
      expect((tree.value as ArchTree).changedCount).toBe(3)
    }

    const diagram = await dispatchArchModelRpc(ctx, service, 'getDiagram', {
      workspaceRoot: workspace,
      path: 'team/flow.mmd',
      proposalId: 'plan-wire',
    })
    expect(diagram.ok).toBe(true)
    if (diagram.ok) {
      expect(diagram.value as Diagram).toMatchObject({
        path: 'team/flow.mmd',
        proposalId: 'plan-wire',
        proposalStatus: 'modified',
      })
    }

    const fallback = await dispatchArchModelRpc(ctx, service, 'getTree', {
      workspaceRoot: workspace,
      proposalId: 'missing-wire-plan',
    })
    expect(fallback.ok).toBe(true)
    if (fallback.ok) {
      expect((fallback.value as ArchTree).candidateInvalid).toBe(true)
    }

    const invalidPath = await dispatchArchModelRpc(ctx, service, 'getDiagram', {
      workspaceRoot: workspace,
      path: '../escape.mmd',
    })
    expect(invalidPath.ok).toBe(false)
    if (!invalidPath.ok) expect(invalidPath.error.code).toBe('invalid-path')
  })

  it('binds SSE first frames to the selected candidate and emits fallback markers without client refetch', async () => {
    await setupSparseProposal(workspace, 'plan-stream')
    const service = new ArchModelService(ctx)

    const readFirstReady = async (proposalId: string): Promise<{ status: number; text: string }> => {
      const ac = new AbortController()
      const req = new Request(
        `http://127.0.0.1/api/arch-model/events?workspaceRoot=${encodeURIComponent(workspace)}&proposalId=${proposalId}`,
        { signal: ac.signal },
      )
      const res = await handleArchModelEventsRequest(ctx, service, req)
      if (res.status !== 200) return { status: res.status, text: await res.text() }
      const reader = res.body!.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      try {
        const deadline = Date.now() + 2500
        while (Date.now() < deadline) {
          const { value, done } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          if (buffer.includes('event: ready')) break
        }
      } finally {
        ac.abort()
        await reader.cancel()
      }
      return { status: res.status, text: buffer }
    }

    const selected = await readFirstReady('plan-stream')
    expect(selected.status).toBe(200)
    expect(selected.text).toContain('event: ready')
    expect(selected.text).toContain('"proposalId":"plan-stream"')
    expect(selected.text).toContain('team/flow.mmd')
    expect(selected.text).toContain('"candidateInvalid":false')
    expect(selected.text).toContain('"candidateCleared":false')
    expect(selected.text).toContain('"error":null')

    const fallback = await readFirstReady('missing-stream-plan')
    expect(fallback.status).toBe(200)
    expect(fallback.text).toContain('"candidateInvalid":true')
    expect(fallback.text).toContain('"error":null')
  })
})

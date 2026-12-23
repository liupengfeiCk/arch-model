import { access, chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import yaml from 'js-yaml'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ArchModelService,
  ArchNotFoundError,
  ArchPathError,
  ProposalLifecycle,
  ProposalLifecycleError,
  ProposalMetadataError,
  ProposalOverlay,
  WorkspaceStore,
  type ArchProposalStatus,
  type ArchProposalSummary,
  type ProposalLifecycleOverlay,
  type ProposalMetadata,
} from '../src/index.ts'
import { dispatchArchModelRpc } from '../src/wire/index.ts'

const VALID_META = [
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

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function setupProposal(
  workspace: string,
  id: string,
  meta: string = VALID_META,
): Promise<{ readonly rootDir: string; readonly proposalDir: string }> {
  const rootDir = join(workspace, '.arch')
  const proposalDir = join(rootDir, '.evolve', id)
  await mkdir(join(rootDir, 'team', 'impl'), { recursive: true })
  await writeFile(join(rootDir, 'context.mmd'), 'flowchart TD\n  Team["团队域"] --> Store["存储"]\n')
  await writeFile(join(rootDir, 'team', 'flow.mmd'), 'flowchart TD\n  Entry["入口"] --> Legacy["兼容旧格式"]\n')
  await writeFile(join(rootDir, 'team', 'impl', 'seq-sweeper.mmd'), 'sequenceDiagram\n  Sweeper->>Store: 清扫\n')
  await mkdir(join(proposalDir, 'team'), { recursive: true })
  await writeFile(join(proposalDir, 'proposal.yml'), meta)
  await writeFile(join(proposalDir, 'team', 'flow.mmd'), 'flowchart TD\n  Entry["入口"] --> SingleStore["单一真相源"]\n')
  await writeFile(join(proposalDir, 'team', 'domain.mmd'), 'classDiagram\n  class StateStore\n')
  return { rootDir, proposalDir }
}

function makeMetadata(overrides: Partial<ProposalMetadata> = {}): ProposalMetadata {
  return {
    title: 'fake',
    status: 'draft',
    strategy: 'model-shift',
    scope: [],
    summary: '',
    complexity: {
      eliminatedAccidental: [],
      localizedEssential: [],
      newAbstractions: [],
    },
    edgeDecisions: [],
    deletedDiagrams: [],
    ...overrides,
  }
}

function makeSummary(
  status: ArchProposalStatus = 'approved',
  modified: readonly string[] = [],
): ArchProposalSummary {
  return {
    id: 'fake',
    title: 'fake',
    status,
    strategy: 'model-shift',
    scope: [],
    summary: '',
    complexity: {
      eliminatedAccidental: [],
      localizedEssential: [],
      newAbstractions: [],
    },
    edgeDecisions: [],
    deletedDiagrams: [],
    modifiedDiagrams: modified,
    addedDiagrams: [],
    openAnnotations: 0,
    addedNodes: 0,
    removedNodes: 0,
  }
}

class FaultyOverlay implements ProposalLifecycleOverlay {
  meta: ProposalMetadata
  readonly statusWrites: ArchProposalStatus[] = []
  readonly cleanupCalls: string[] = []
  readonly cleanupSiblingCalls: string[] = []
  candidatePresent = true
  failStatusWrite = false
  failSiblingCleanup = false
  failSummary = false
  failCleanup = false
  summary = makeSummary('approved')
  siblingResult: readonly string[] = ['sibling']

  constructor(status: ArchProposalStatus = 'draft') {
    this.meta = makeMetadata({ status })
  }

  async readMetadata(): Promise<ProposalMetadata> {
    return this.meta
  }

  async updateStatus(_archRoot: string, _proposalId: string, status: ArchProposalStatus): Promise<void> {
    this.statusWrites.push(status)
    if (this.failStatusWrite) throw new Error('status write failed')
    this.meta = { ...this.meta, status }
  }

  async cleanupSiblings(_archRoot: string, keepProposalId: string): Promise<readonly string[]> {
    this.cleanupSiblingCalls.push(keepProposalId)
    if (this.failSiblingCleanup) throw new Error('sibling cleanup failed')
    return this.siblingResult
  }

  async inspectSummary(): Promise<ArchProposalSummary> {
    if (this.failSummary) throw new Error('diff recalc failed')
    return this.summary
  }

  async setEdgeVerdict(): Promise<ArchProposalSummary> {
    return this.summary
  }

  async cleanupProposal(_archRoot: string, proposalId?: string): Promise<void> {
    this.cleanupCalls.push(proposalId ?? '*')
    if (this.failCleanup) throw new Error('cleanup failed')
    if (proposalId === undefined) this.candidatePresent = false
    else this.candidatePresent = false
  }
}

describe('ProposalOverlay', () => {
  let workspace: string
  let ctx: Context
  let store: WorkspaceStore
  let overlay: ProposalOverlay

  beforeEach(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'dsh-arch-proposal-overlay-'))
    ctx = new Context()
    store = new WorkspaceStore(ctx)
    overlay = new ProposalOverlay(store)
  })

  afterEach(async () => {
    store.dispose()
    await ctx.fiber.dispose()
    await rm(workspace, { recursive: true, force: true })
  })

  it('keeps sparse overlay semantics and copy-on-write inside the sandbox without leaking sandbox bookkeeping', async () => {
    const { rootDir, proposalDir } = await setupProposal(workspace, 'plan-single-sot')
    const baseFiles = await store.listFiles(rootDir)

    const summary = await overlay.inspectSummary(rootDir, 'plan-single-sot', baseFiles)
    expect(summary.modifiedDiagrams).toEqual(['team/flow.mmd'])
    expect(summary.addedDiagrams).toEqual(['team/domain.mmd'])
    expect(summary.deletedDiagrams).toEqual(['team/impl/seq-sweeper.mmd'])
    expect(summary.addedNodes).toBeGreaterThan(0)
    expect(summary.removedNodes).toBeGreaterThan(0)
    expect('proposalDir' in summary).toBe(false)
    expect('overlayFiles' in summary).toBe(false)

    const treeState = await overlay.readTreeState(rootDir, 'plan-single-sot', baseFiles)
    expect(treeState.selected).toBe('candidate')
    expect(treeState.proposalId).toBe('plan-single-sot')
    expect(treeState.files).toEqual([
      'context.mmd',
      'team/domain.mmd',
      'team/flow.mmd',
      'team/impl/seq-sweeper.mmd',
    ])
    expect(treeState.statuses?.get('team/flow.mmd')).toBe('modified')
    expect(treeState.statuses?.get('team/domain.mmd')).toBe('added')
    expect(treeState.statuses?.get('team/impl/seq-sweeper.mmd')).toBe('deleted')
    expect(treeState.statuses?.get('context.mmd')).toBeUndefined()
    expect('proposalDir' in treeState).toBe(false)
    expect('overlayFiles' in treeState).toBe(false)
    expect('deletedSet' in treeState).toBe(false)

    const unchanged = await overlay.readDiagram(rootDir, 'plan-single-sot', 'context.mmd')
    expect(unchanged.selected).toBe('candidate')
    expect(unchanged.proposalStatus).toBe('unchanged')
    expect(unchanged.mermaid).toContain('Team["团队域"]')
    expect(unchanged.mermaid).not.toContain('@review')

    const deleted = await overlay.readDiagram(rootDir, 'plan-single-sot', 'team/impl/seq-sweeper.mmd')
    expect(deleted.selected).toBe('candidate')
    expect(deleted.proposalStatus).toBe('deleted')
    expect(deleted.mermaid).toContain('Sweeper->>Store')

    const formalContextAbs = join(rootDir, 'context.mmd')
    const formalContextBefore = await readFile(formalContextAbs, 'utf8')
    const candidateContext = [
      formalContextBefore.trimEnd(),
      '%% @review id=r1 author=human kind=question status=open targets=diagram | 候选问题',
      '',
    ].join('\n')
    await overlay.writeDiagram(rootDir, 'plan-single-sot', 'context.mmd', candidateContext)

    expect(await readFile(formalContextAbs, 'utf8')).toBe(formalContextBefore)
    expect(await exists(join(proposalDir, 'context.mmd'))).toBe(true)
    const afterWrite = await overlay.readDiagram(rootDir, 'plan-single-sot', 'context.mmd')
    expect(afterWrite.selected).toBe('candidate')
    expect(afterWrite.mermaid).toContain('候选问题')
    expect(await readFile(formalContextAbs, 'utf8')).not.toContain('候选问题')

    await expect(
      overlay.writeDiagram(rootDir, 'plan-single-sot', '../escape.mmd', 'flowchart TD\n  X --> Y\n'),
    ).rejects.toThrow(ArchPathError)

    const externalLinkTarget = join(workspace, 'outside.mmd')
    await writeFile(externalLinkTarget, 'flowchart TD\n  Outside --> X\n')
    await symlink(externalLinkTarget, join(proposalDir, 'escape-link.mmd'))
    await expect(
      overlay.writeDiagram(rootDir, 'plan-single-sot', 'escape-link.mmd', 'flowchart TD\n  Bad --> Link\n'),
    ).rejects.toThrow(ArchPathError)
    expect(await readFile(externalLinkTarget, 'utf8')).toBe('flowchart TD\n  Outside --> X\n')
  })

  it('uses single-contract metadata defaults and rejects aliases, loose lists and bad paths', async () => {
    const rootDir = join(workspace, '.arch')
    await mkdir(join(rootDir, '.evolve', 'defaults'), { recursive: true })
    const defaults = await overlay.readMetadata(rootDir, 'defaults')
    expect(defaults).toEqual({
      title: 'defaults',
      status: 'draft',
      strategy: 'model-shift',
      scope: [],
      summary: '',
      complexity: { eliminatedAccidental: [], localizedEssential: [], newAbstractions: [] },
      edgeDecisions: [],
      deletedDiagrams: [],
    })

    const { rootDir: validRoot } = await setupProposal(workspace, 'valid-meta', `${VALID_META}legacyUnknown: drop-me\n`)
    const baseFiles = await store.listFiles(validRoot)
    const updated = await overlay.setEdgeVerdict(validRoot, 'valid-meta', 'e1', 'cut', baseFiles)
    expect(updated.edgeDecisions[0]?.verdict).toBe('cut')
    expect(updated.title).toBe('推荐方案 · 单一真相源收敛')
    const written = yaml.load(
      await readFile(join(validRoot, '.evolve', 'valid-meta', 'proposal.yml'), 'utf8'),
    ) as Record<string, unknown>
    expect(written.status).toBe('draft')
    expect(written.strategy).toBe('model-shift')
    expect(written.legacyUnknown).toBeUndefined()
    expect(Object.keys(written).sort()).toEqual([
      'complexity',
      'deletedDiagrams',
      'edgeDecisions',
      'scope',
      'status',
      'strategy',
      'summary',
      'title',
    ])

    const badCases: Array<{ readonly id: string; readonly meta: string; readonly error?: new (...args: never[]) => Error }> = [
      { id: 'bad-strategy-alias', meta: VALID_META.replace('strategy: model-shift', 'strategy: contain') },
      { id: 'bad-verdict-alias', meta: VALID_META.replace('verdict: pending', 'verdict: retain') },
      { id: 'bad-status', meta: VALID_META.replace('status: draft', 'status: archived') },
      { id: 'bad-scope-string', meta: VALID_META.replace('scope:\n  - team', 'scope: team') },
      { id: 'bad-scope-item', meta: VALID_META.replace('  - team', '  - team\n  - 1') },
      { id: 'bad-targets', meta: VALID_META.replace('    targets: [Legacy]', '    targets: Legacy') },
      { id: 'bad-yaml', meta: 'title: [unclosed\n' },
      {
        id: 'bad-deleted-path',
        meta: VALID_META.replace('  - team/impl/seq-sweeper.mmd', '  - ../escape.mmd'),
        error: ArchPathError,
      },
      {
        id: 'bad-edge-diagram',
        meta: VALID_META.replace('    diagram: team/flow.mmd', '    diagram: ../escape.mmd'),
        error: ArchPathError,
      },
    ]
    for (const bad of badCases) {
      const dir = join(rootDir, '.evolve', bad.id)
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'proposal.yml'), bad.meta)
      const read = overlay.readMetadata(rootDir, bad.id)
      if (bad.error !== undefined) await expect(read).rejects.toThrow(bad.error)
      else await expect(read).rejects.toThrow(ProposalMetadataError)
    }

    const beforeMiss = await readFile(join(validRoot, '.evolve', 'valid-meta', 'proposal.yml'), 'utf8')
    await expect(
      overlay.setEdgeVerdict(validRoot, 'valid-meta', 'missing-edge', 'keep', baseFiles),
    ).rejects.toThrow(ArchNotFoundError)
    expect(await readFile(join(validRoot, '.evolve', 'valid-meta', 'proposal.yml'), 'utf8')).toBe(beforeMiss)
  })

  it('falls back to formal for an invalid read selection but fails strict candidate reads', async () => {
    const { rootDir } = await setupProposal(workspace, 'valid-proposal')
    const service = new ArchModelService(ctx)

    const fallbackDiagram = await service.readDiagram(workspace, 'context.mmd', 'missing-proposal')
    expect(fallbackDiagram.candidateInvalid).toBe(true)
    expect(fallbackDiagram.mermaid).toContain('Team["团队域"]')
    expect(fallbackDiagram.proposalId).toBeUndefined()

    const fallbackTree = await service.getTree(workspace, 'missing-proposal')
    expect(fallbackTree.candidateInvalid).toBe(true)
    expect(fallbackTree.nodes.some(node => node.name === 'context.mmd')).toBe(true)

    await expect(
      service.addAnnotation(
        workspace,
        'context.mmd',
        { author: 'human', kind: 'question', targets: ['Team'], message: '不应回退正式写回' },
        'missing-proposal',
      ),
    ).rejects.toThrow(ArchNotFoundError)
    expect(await readFile(join(rootDir, 'context.mmd'), 'utf8')).not.toContain('@review')

    const malformed = join(rootDir, '.evolve', 'bad-meta')
    await mkdir(malformed, { recursive: true })
    await writeFile(join(malformed, 'proposal.yml'), 'strategy: contain\n')
    const rpc = await dispatchArchModelRpc(ctx, service, 'setEdgeVerdict', {
      workspaceRoot: workspace,
      proposalId: 'bad-meta',
      edgeId: 'e1',
      verdict: 'cut',
    })
    expect(rpc.ok).toBe(false)
    if (!rpc.ok) expect(rpc.error.code).toBe('bad-request')
  })

  it('clears a candidate on candidate read failure and falls back to formal', async () => {
    if (process.getuid?.() === 0) return
    const { rootDir, proposalDir } = await setupProposal(workspace, 'unreadable')
    const overlayFile = join(proposalDir, 'team', 'flow.mmd')
    await chmod(overlayFile, 0)
    try {
      const service = new ArchModelService(ctx)
      const diag = await service.readDiagram(workspace, 'team/flow.mmd', 'unreadable')
      expect(diag.candidateCleared).toBe(true)
      expect(diag.mermaid).toContain('Legacy["兼容旧格式"]')
      const tree = await service.getTree(workspace, 'unreadable')
      expect(tree.candidateCleared).toBe(true)
      expect(await readFile(join(rootDir, 'team', 'flow.mmd'), 'utf8')).toContain('Legacy["兼容旧格式"]')
    } finally {
      await chmod(overlayFile, 0o644)
    }
  })

  it('propagates formal baseline read failures instead of silently dropping candidates', async () => {
    if (process.getuid?.() === 0) return
    const { rootDir } = await setupProposal(workspace, 'formal-read-fail')
    const formalContext = join(rootDir, 'context.mmd')
    await chmod(formalContext, 0)
    try {
      const baseFiles = await store.listFiles(rootDir)
      await expect(overlay.listProposals(rootDir, baseFiles)).rejects.toThrow()
      await expect(overlay.inspectSummary(rootDir, 'formal-read-fail', baseFiles)).rejects.toThrow()
      await expect(overlay.readTreeState(rootDir, 'formal-read-fail', baseFiles)).rejects.toThrow()
      await expect(overlay.readDiagram(rootDir, 'formal-read-fail', 'context.mmd')).rejects.toThrow()

      const service = new ArchModelService(ctx)
      const rpc = await dispatchArchModelRpc(ctx, service, 'getTree', { workspaceRoot: workspace })
      expect(rpc.ok).toBe(false)
      if (!rpc.ok) expect(rpc.error.code).toBe('read-failed')
    } finally {
      await chmod(formalContext, 0o644)
    }
  })
})

describe('ProposalLifecycle', () => {
  let workspace: string
  let ctx: Context
  let store: WorkspaceStore
  let overlay: ProposalOverlay

  beforeEach(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'dsh-arch-proposal-lifecycle-'))
    ctx = new Context()
    store = new WorkspaceStore(ctx)
    overlay = new ProposalOverlay(store)
  })

  afterEach(async () => {
    store.dispose()
    await ctx.fiber.dispose()
    await rm(workspace, { recursive: true, force: true })
  })

  it('drives draft -> approved -> converging -> archived and rejects terminal/illegal transitions on real files', async () => {
    const { rootDir } = await setupProposal(workspace, 'plan-single-sot')
    const lifecycle = new ProposalLifecycle(overlay)
    const baseFiles = await store.listFiles(rootDir)

    expect(await lifecycle.stateOf(rootDir, 'plan-single-sot')).toBe('draft')
    await expect(lifecycle.archive(rootDir, 'plan-single-sot', baseFiles)).rejects.toThrow(ProposalLifecycleError)
    await expect(lifecycle.discard(rootDir, 'plan-single-sot')).resolves.toBeUndefined()

    const second = await setupProposal(workspace, 'plan-approve')
    const secondBase = await store.listFiles(second.rootDir)
    const lifecycle2 = new ProposalLifecycle(overlay)
    expect(await lifecycle2.stateOf(second.rootDir, 'plan-approve')).toBe('draft')
    const verdict = await lifecycle2.setEdgeVerdict(second.rootDir, 'plan-approve', 'e1', 'cut', secondBase)
    expect(verdict.edgeDecisions[0]?.verdict).toBe('cut')

    const approved = await lifecycle2.approve(second.rootDir, 'plan-approve', secondBase)
    expect(approved.status).toBe('approved')
    expect('addedNodes' in approved).toBe(false)
    expect('removedNodes' in approved).toBe(false)
    expect(await lifecycle2.stateOf(second.rootDir, 'plan-approve')).toBe('approved')
    expect(await new ProposalLifecycle(overlay).stateOf(second.rootDir, 'plan-approve')).toBe('approved')
    await expect(lifecycle2.setEdgeVerdict(second.rootDir, 'plan-approve', 'e1', 'keep', secondBase))
      .rejects.toThrow(ProposalLifecycleError)

    // One vertical slice converges `team/flow.mmd`; remaining diffs stay non-zero.
    await writeFile(join(second.rootDir, 'team', 'flow.mmd'), 'flowchart TD\n  Entry["入口"] --> SingleStore["单一真相源"]\n')
    const partialBase = await store.listFiles(second.rootDir)
    expect(await lifecycle2.stateOf(second.rootDir, 'plan-approve', partialBase)).toBe('converging')
    expect(await new ProposalLifecycle(overlay).stateOf(second.rootDir, 'plan-approve')).toBe('converging')
    await expect(lifecycle2.archive(second.rootDir, 'plan-approve', partialBase))
      .rejects.toThrow(ProposalLifecycleError)
    expect(await lifecycle2.stateOf(second.rootDir, 'plan-approve', partialBase)).toBe('converging')
    await expect(lifecycle2.discard(second.rootDir, 'plan-approve'))
      .rejects.toThrow(ProposalLifecycleError)
    expect(await lifecycle2.stateOf(second.rootDir, 'plan-approve', partialBase)).toBe('converging')
    expect(await exists(join(second.rootDir, '.evolve', 'plan-approve', 'proposal.yml'))).toBe(true)

    await writeFile(join(second.rootDir, 'team', 'domain.mmd'), 'classDiagram\n  class StateStore\n')
    await rm(join(second.rootDir, 'team', 'impl', 'seq-sweeper.mmd'))
    const convergedBase = await store.listFiles(second.rootDir)
    expect(await lifecycle2.stateOf(second.rootDir, 'plan-approve', convergedBase)).toBe('converging')
    await lifecycle2.archive(second.rootDir, 'plan-approve', convergedBase)
    expect(await lifecycle2.stateOf(second.rootDir, 'plan-approve')).toBe('archived')
    expect(await exists(join(second.rootDir, '.evolve'))).toBe(false)
    expect(await readFile(join(second.rootDir, 'team', 'flow.mmd'), 'utf8')).toContain('单一真相源')

    await expect(lifecycle2.archive(second.rootDir, 'plan-approve', secondBase)).rejects.toThrow(ProposalLifecycleError)
    await expect(lifecycle2.discard(second.rootDir, 'plan-approve')).rejects.toThrow(ProposalLifecycleError)
    await expect(lifecycle2.approve(second.rootDir, 'plan-approve', secondBase)).rejects.toThrow(ProposalLifecycleError)
    await expect(lifecycle2.setEdgeVerdict(second.rootDir, 'plan-approve', 'e1', 'keep', secondBase))
      .rejects.toThrow(ProposalLifecycleError)
  })

  it('keeps lifecycle non-rollback on approve partial failures and preserves the sandbox on cleanup failure', async () => {
    const draftOverlay = new FaultyOverlay('draft')
    const draftLifecycle = new ProposalLifecycle(draftOverlay)

    draftOverlay.failStatusWrite = true
    await expect(draftLifecycle.approve('/root', 'p1', [])).rejects.toThrow('status write failed')
    expect(draftOverlay.meta.status).toBe('draft')
    expect(await draftLifecycle.stateOf('/root', 'p1')).toBe('draft')
    expect(draftOverlay.statusWrites).toEqual(['approved'])

    const siblingOverlay = new FaultyOverlay('draft')
    siblingOverlay.failSiblingCleanup = true
    const siblingLifecycle = new ProposalLifecycle(siblingOverlay)
    await expect(siblingLifecycle.approve('/root', 'p2', [])).rejects.toThrow('sibling cleanup failed')
    expect(siblingOverlay.meta.status).toBe('approved')
    expect(await siblingLifecycle.stateOf('/root', 'p2')).toBe('approved')
    expect(siblingOverlay.statusWrites).toEqual(['approved'])

    const diffOverlay = new FaultyOverlay('draft')
    diffOverlay.failSummary = true
    const diffLifecycle = new ProposalLifecycle(diffOverlay)
    await expect(diffLifecycle.approve('/root', 'p3', [])).rejects.toThrow('diff recalc failed')
    expect(diffOverlay.meta.status).toBe('approved')
    expect(await diffLifecycle.stateOf('/root', 'p3')).toBe('approved')
    expect(diffOverlay.statusWrites).toEqual(['approved'])

    const archiveOverlay = new FaultyOverlay('approved')
    archiveOverlay.failCleanup = true
    archiveOverlay.summary = makeSummary('approved', [])
    const archiveLifecycle = new ProposalLifecycle(archiveOverlay)
    await expect(archiveLifecycle.archive('/root', 'p4', [])).rejects.toThrow('cleanup failed')
    expect(await archiveLifecycle.stateOf('/root', 'p4')).toBe('converging')
    expect(archiveOverlay.candidatePresent).toBe(true)
    expect(archiveOverlay.cleanupCalls).toEqual(['p4'])
    archiveOverlay.failCleanup = false
    await archiveLifecycle.archive('/root', 'p4', [])
    expect(await archiveLifecycle.stateOf('/root', 'p4')).toBe('archived')
    expect(archiveOverlay.candidatePresent).toBe(false)
    await expect(archiveLifecycle.archive('/root', 'p4', [])).rejects.toThrow(ProposalLifecycleError)

    const discardOverlay = new FaultyOverlay('draft')
    discardOverlay.failCleanup = true
    const discardLifecycle = new ProposalLifecycle(discardOverlay)
    await expect(discardLifecycle.discard('/root', 'p5')).rejects.toThrow('cleanup failed')
    expect(discardOverlay.candidatePresent).toBe(true)
    expect(await discardLifecycle.stateOf('/root', 'p5')).toBe('draft')
    discardOverlay.failCleanup = false
    await discardLifecycle.discard('/root', 'p5')
    expect(await discardLifecycle.stateOf('/root', 'p5')).toBe('discarded')
    expect(discardOverlay.candidatePresent).toBe(false)
    await expect(discardLifecycle.discard('/root', 'p5')).rejects.toThrow(ProposalLifecycleError)

    const approvedDiscardOverlay = new FaultyOverlay('approved')
    approvedDiscardOverlay.failCleanup = true
    approvedDiscardOverlay.summary = makeSummary('approved', [])
    const approvedDiscardLifecycle = new ProposalLifecycle(approvedDiscardOverlay)
    await expect(approvedDiscardLifecycle.discard('/root', 'p6')).rejects.toThrow('cleanup failed')
    expect(approvedDiscardOverlay.candidatePresent).toBe(true)
    expect(await approvedDiscardLifecycle.stateOf('/root', 'p6')).toBe('approved')
  })

  it('keeps the approved lifecycle record unchanged when discard validation sees formal drift', async () => {
    const { rootDir, proposalDir } = await setupProposal(workspace, 'plan-discard-drift')
    const lifecycle = new ProposalLifecycle(overlay)
    const baseFiles = await store.listFiles(rootDir)
    await lifecycle.approve(rootDir, 'plan-discard-drift', baseFiles)
    expect((await overlay.readLifecycleRecord(rootDir, 'plan-discard-drift'))?.phase).toBe('approved')

    await writeFile(
      join(rootDir, 'team', 'flow.mmd'),
      'flowchart TD\n  Entry["入口"] --> Partial["部分收敛"]\n',
    )
    const persistedBefore = await readFile(join(proposalDir, '.lifecycle.json'), 'utf8')
    await expect(lifecycle.discard(rootDir, 'plan-discard-drift')).rejects.toThrow(ProposalLifecycleError)
    expect(await readFile(join(proposalDir, '.lifecycle.json'), 'utf8')).toBe(persistedBefore)
    expect((await overlay.readLifecycleRecord(rootDir, 'plan-discard-drift'))?.phase).toBe('approved')
    expect(await exists(join(proposalDir, 'proposal.yml'))).toBe(true)

    await expect(
      lifecycle.discardProposal({ workspaceRoot: workspace }, 'plan-discard-drift'),
    ).rejects.toThrow(ProposalLifecycleError)
    expect(await readFile(join(proposalDir, '.lifecycle.json'), 'utf8')).toBe(persistedBefore)
    expect((await overlay.readLifecycleRecord(rootDir, 'plan-discard-drift'))?.phase).toBe('approved')
  })

  it('preserves the candidate sandbox and formal diagrams when archive cleanup fails', async () => {
    if (process.getuid?.() === 0) return
    const { rootDir, proposalDir } = await setupProposal(workspace, 'archive-cleanup-fail')
    const lifecycle = new ProposalLifecycle(overlay)
    const baseFiles = await store.listFiles(rootDir)
    await lifecycle.approve(rootDir, 'archive-cleanup-fail', baseFiles)

    await writeFile(join(rootDir, 'team', 'flow.mmd'), 'flowchart TD\n  Entry["入口"] --> SingleStore["单一真相源"]\n')
    await writeFile(join(rootDir, 'team', 'domain.mmd'), 'classDiagram\n  class StateStore\n')
    await rm(join(rootDir, 'team', 'impl', 'seq-sweeper.mmd'))
    const convergedBase = await store.listFiles(rootDir)
    const formalFlowBefore = await readFile(join(rootDir, 'team', 'flow.mmd'), 'utf8')

    await chmod(proposalDir, 0o555)
    try {
      await expect(lifecycle.archive(rootDir, 'archive-cleanup-fail', convergedBase))
        .rejects.toThrow()
      expect(await lifecycle.stateOf(rootDir, 'archive-cleanup-fail')).toBe('converging')
      expect(await exists(join(proposalDir, 'proposal.yml'))).toBe(true)
      expect(await readFile(join(rootDir, 'team', 'flow.mmd'), 'utf8')).toBe(formalFlowBefore)
    } finally {
      await chmod(proposalDir, 0o755)
    }

    await lifecycle.archive(rootDir, 'archive-cleanup-fail', convergedBase)
    expect(await lifecycle.stateOf(rootDir, 'archive-cleanup-fail')).toBe('archived')
    expect(await exists(proposalDir)).toBe(false)
    expect(await readFile(join(rootDir, 'team', 'flow.mmd'), 'utf8')).toBe(formalFlowBefore)
  })

  it('resolves target roots through overlay and archives converged approved candidates via lifecycle', async () => {
    const { rootDir } = await setupProposal(workspace, 'plan-target-archive')
    const lifecycle = new ProposalLifecycle(overlay)
    const resolveSpy = vi.spyOn(overlay, 'resolveTreeRoot')
    const listSpy = vi.spyOn(overlay, 'listFiles')
    const target = { workspaceRoot: workspace }

    const verdict = await lifecycle.setEdgeVerdict(target, 'plan-target-archive', 'e1', 'cut')
    expect(verdict.edgeDecisions[0]?.verdict).toBe('cut')
    expect(resolveSpy).toHaveBeenCalled()
    expect(listSpy).toHaveBeenCalled()

    const approved = await lifecycle.approveProposal(target, 'plan-target-archive')
    expect(approved.status).toBe('approved')
    expect(await lifecycle.stateOf(rootDir, 'plan-target-archive')).toBe('approved')

    await writeFile(join(rootDir, 'team', 'flow.mmd'), 'flowchart TD\n  Entry["入口"] --> SingleStore["单一真相源"]\n')
    await writeFile(join(rootDir, 'team', 'domain.mmd'), 'classDiagram\n  class StateStore\n')
    await rm(join(rootDir, 'team', 'impl', 'seq-sweeper.mmd'))
    const formalFlow = await readFile(join(rootDir, 'team', 'flow.mmd'), 'utf8')

    await lifecycle.discardProposal(target, 'plan-target-archive')
    expect(await lifecycle.stateOf(rootDir, 'plan-target-archive')).toBe('archived')
    expect(await exists(join(rootDir, '.evolve'))).toBe(false)
    expect(await readFile(join(rootDir, 'team', 'flow.mmd'), 'utf8')).toBe(formalFlow)
  })
})

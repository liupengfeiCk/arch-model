import { access, chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ArchModelService,
  ArchNotFoundError,
  ArchPathError,
  ProposalMetadataError,
  ProposalOverlay,
  ReviewLedger,
  ViewQuery,
  WorkspaceStore,
  type ArchTree,
  type Diagram,
} from '../src/index.ts'
import { dispatchArchModelRpc } from '../src/wire/index.ts'

const CANDIDATE_META = [
  'title: 候选写回复核',
  'status: draft',
  'strategy: localize',
  'scope:',
  '  - context',
  'summary: 只改候选沙箱的批注',
  'complexity:',
  '  eliminatedAccidental: []',
  '  localizedEssential: []',
  '  newAbstractions: []',
  'edgeDecisions: []',
  'deletedDiagrams: []',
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

async function setupProposal(workspace: string, id: string): Promise<string> {
  const rootDir = join(workspace, '.arch')
  await mkdir(join(rootDir, '.evolve', id), { recursive: true })
  await writeFile(
    join(rootDir, 'context.mmd'),
    'flowchart TD\n  Team["团队域"] --> Store["存储"]\n',
  )
  await writeFile(
    join(rootDir, 'other.mmd'),
    'flowchart TD\n  Other["其他"] --> Done["完成"]\n',
  )
  await writeFile(join(rootDir, '.evolve', id, 'proposal.yml'), CANDIDATE_META)
  return rootDir
}

describe('ReviewLedger', () => {
  let workspace: string
  let ctx: Context
  let store: WorkspaceStore
  let overlay: ProposalOverlay
  let ledger: ReviewLedger

  beforeEach(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'dsh-arch-review-ledger-'))
    ctx = new Context()
    store = new WorkspaceStore(ctx)
    overlay = new ProposalOverlay(store)
    ledger = new ReviewLedger(store, overlay)
  })

  afterEach(async () => {
    store.dispose()
    await ctx.fiber.dispose()
    await rm(workspace, { recursive: true, force: true })
  })

  it('parses threads and feeds the same read counts to ViewQuery and the service', async () => {
    const rootDir = join(workspace, '.arch')
    await mkdir(rootDir, { recursive: true })
    const source = [
      'flowchart TD',
      '  A --> B',
      '',
      '%% @review id=r1 author=ai:architect kind=proposal status=open targets=A | 合并清理协议',
      '%% @reply to=r1 author=ai:verifier | 请补失败分支',
      '%% @reply to=r1 author=human | 以图为准',
      '%% @review id=r2 author=human kind=drift status=open targets=B | 终态需要说明',
      '%% @review id=r9 author=ai:verifier kind=design status=resolved targets=diagram | 已修复',
      '',
    ].join('\n')
    await writeFile(join(rootDir, 'flow.mmd'), source)

    const expected = ledger.readAnnotations(source)
    expect(expected).toHaveLength(3)
    expect(expected[0]?.replies.map(reply => `${reply.author}:${reply.message}`)).toEqual([
      'ai:verifier:请补失败分支',
      'human:以图为准',
    ])
    expect(ledger.countOpen(source)).toBe(2)

    const query = new ViewQuery(store, overlay, ledger)
    const queried = await query.readDiagram(workspace, 'flow.mmd')
    expect(queried.annotations).toEqual(expected)
    const tree = await query.getTree(workspace)
    expect(tree.nodes[0]?.openAnnotations).toBe(2)

    const service = new ArchModelService(ctx)
    expect(service.reviewLedger).toBeInstanceOf(ReviewLedger)
    const serviceDiagram = await service.readDiagram(workspace, 'flow.mmd')
    expect(serviceDiagram.annotations).toEqual(expected)
    const serviceTree = await service.getTree(workspace)
    expect(serviceTree.nodes[0]?.openAnnotations).toBe(2)
  })

  it('writes all five annotation operations to a formal graph with author, thread and cascade semantics', async () => {
    const rootDir = join(workspace, '.arch')
    await mkdir(rootDir, { recursive: true })
    const original = 'flowchart TD\n  A["入口"] --> B["完成"]\n'
    const path = join(rootDir, 'flow.mmd')
    await writeFile(path, original)

    const first = await ledger.addAnnotation(workspace, 'flow.mmd', {
      author: 'ai:architect',
      kind: 'proposal',
      targets: ['A', 'B'],
      message: '把两条路径合并为共性协议',
    })
    expect(first.mermaid.startsWith(original)).toBe(true)
    expect(first.annotations[0]).toMatchObject({
      id: 'r1',
      author: 'ai:architect',
      kind: 'proposal',
      status: 'open',
      targets: ['A', 'B'],
    })

    const second = await ledger.addAnnotation(workspace, 'flow.mmd', {
      author: 'ai:implementer',
      kind: 'drift',
      targets: ['B'],
      message: '终态缺少失败回退',
    })
    expect(second.annotations.map(annotation => annotation.id)).toEqual(['r1', 'r2'])

    const replied = await ledger.replyAnnotation(workspace, 'flow.mmd', 'r1', {
      author: 'ai:verifier',
      message: '请补失败分支',
    })
    const secondReply = await ledger.replyAnnotation(workspace, 'flow.mmd', 'r1', {
      author: 'ai:后端主程',
      message: '已补单测',
    })
    expect(secondReply.annotations[0]?.replies.map(reply => `${reply.author}:${reply.message}`)).toEqual([
      'ai:verifier:请补失败分支',
      'ai:后端主程:已补单测',
    ])
    expect(replied.annotations[0]?.replies).toHaveLength(1)

    const resolved = await ledger.setAnnotationStatus(workspace, 'flow.mmd', 'r1', 'resolved')
    expect(ledger.countOpen(resolved.mermaid)).toBe(1)

    const cleared = await ledger.clearResolvedAnnotations(workspace, 'flow.mmd')
    expect(cleared.annotations.map(annotation => annotation.id)).toEqual(['r2'])
    expect(cleared.mermaid).not.toContain('@reply')
    expect(await readFile(path, 'utf8')).toBe(cleared.mermaid)

    const deleted = await ledger.deleteAnnotation(workspace, 'flow.mmd', 'r2')
    expect(deleted.annotations).toEqual([])
    expect(deleted.mermaid).toBe(original)
    expect(await readFile(path, 'utf8')).toBe(original)
    expect(ledger.readAnnotations(deleted.mermaid)).toEqual([])
    expect(ledger.countOpen(deleted.mermaid)).toBe(0)
  })

  it('does not rewrite on misses, empty messages or missing formal targets and classifies path errors', async () => {
    const rootDir = join(workspace, '.arch')
    await mkdir(rootDir, { recursive: true })
    const original = 'flowchart TD\n  A --> B\n'
    const path = join(rootDir, 'flow.mmd')
    await writeFile(path, original)

    if (process.getuid?.() !== 0) await chmod(path, 0o444)
    try {
      const missingReply = await ledger.replyAnnotation(workspace, 'flow.mmd', 'missing', {
        message: '不会写入',
      })
      expect(missingReply.mermaid).toBe(original)
      const missingStatus = await ledger.setAnnotationStatus(workspace, 'flow.mmd', 'missing', 'resolved')
      expect(missingStatus.mermaid).toBe(original)
      const missingDelete = await ledger.deleteAnnotation(workspace, 'flow.mmd', 'missing')
      expect(missingDelete.mermaid).toBe(original)
      const noResolved = await ledger.clearResolvedAnnotations(workspace, 'flow.mmd')
      expect(noResolved.mermaid).toBe(original)
      expect(await readFile(path, 'utf8')).toBe(original)
    } finally {
      await chmod(path, 0o644)
    }

    await expect(ledger.addAnnotation(workspace, 'flow.mmd', {
      kind: 'question',
      targets: ['A'],
      message: '   ',
    })).rejects.toThrow(/message/i)
    expect(await readFile(path, 'utf8')).toBe(original)

    await expect(ledger.addAnnotation(workspace, 'missing.mmd', {
      kind: 'question',
      targets: ['A'],
      message: '不存在图谱',
    })).rejects.toBeInstanceOf(ArchNotFoundError)
    expect(await exists(join(rootDir, 'missing.mmd'))).toBe(false)

    await expect(ledger.addAnnotation(workspace, '../escape.mmd', {
      kind: 'question',
      targets: ['A'],
      message: '路径逃逸',
    })).rejects.toBeInstanceOf(ArchPathError)
    expect(await readFile(path, 'utf8')).toBe(original)
  })

  it('writes candidate annotations strictly with first copy-on-write and never touches formal or missing candidates', async () => {
    const rootDir = await setupProposal(workspace, 'plan-cow')
    const formalContext = join(rootDir, 'context.mmd')
    const formalOther = join(rootDir, 'other.mmd')
    const candidateContext = join(rootDir, '.evolve', 'plan-cow', 'context.mmd')
    const candidateOther = join(rootDir, '.evolve', 'plan-cow', 'other.mmd')
    const formalSource = await readFile(formalContext, 'utf8')
    const formalOtherSource = await readFile(formalOther, 'utf8')

    const added = await ledger.addAnnotation(workspace, 'context.mmd', {
      author: 'ai:architect',
      kind: 'question',
      targets: ['Team'],
      message: '候选退回正式前需要确认',
    }, 'plan-cow')
    expect(added.proposalId).toBe('plan-cow')
    expect(added.proposalStatus).toBe('unchanged')
    expect(added.annotations).toHaveLength(1)
    expect(added.annotations[0]?.author).toBe('ai:architect')
    expect(added.diff).toBeUndefined()
    expect(await readFile(formalContext, 'utf8')).toBe(formalSource)
    expect(await readFile(candidateContext, 'utf8')).toContain('%% @review')

    const replied = await ledger.replyAnnotation(workspace, 'context.mmd', 'r1', {
      author: 'ai:verifier',
      message: '已验证候选沙箱写入',
    }, 'plan-cow')
    expect(replied.annotations[0]?.replies.map(reply => reply.author)).toEqual(['ai:verifier'])
    expect(await readFile(formalContext, 'utf8')).toBe(formalSource)
    expect(await readFile(candidateContext, 'utf8')).toContain('%% @reply')

    const unchangedCandidate = await ledger.replyAnnotation(workspace, 'other.mmd', 'missing', {
      message: '未命中不创建副本',
    }, 'plan-cow')
    expect(unchangedCandidate.mermaid).toBe(formalOtherSource)
    expect(await readFile(formalOther, 'utf8')).toBe(formalOtherSource)
    expect(await exists(candidateOther)).toBe(false)

    await expect(ledger.addAnnotation(workspace, 'context.mmd', {
      kind: 'question',
      targets: ['Team'],
      message: '缺失候选不应回退正式',
    }, 'missing-plan')).rejects.toBeInstanceOf(ArchNotFoundError)
    expect(await readFile(formalContext, 'utf8')).toBe(formalSource)

    await expect(ledger.addAnnotation(workspace, 'context.mmd', {
      kind: 'question',
      targets: ['Team'],
      message: '非法候选不应回退正式',
    }, '../escape')).rejects.toBeInstanceOf(ArchPathError)
    expect(await readFile(formalContext, 'utf8')).toBe(formalSource)

    await writeFile(join(rootDir, '.evolve', 'plan-cow', 'proposal.yml'), 'title: [\n')
    await expect(ledger.addAnnotation(workspace, 'context.mmd', {
      kind: 'question',
      targets: ['Team'],
      message: '候选元数据损坏不应回退正式',
    }, 'plan-cow')).rejects.toBeInstanceOf(ProposalMetadataError)
    expect(await readFile(formalContext, 'utf8')).toBe(formalSource)
    expect(await readFile(candidateContext, 'utf8')).toContain('%% @review')
  })

  it('dispatches RPC annotation writes through the shared ReviewLedger and projects counts through ViewQuery', async () => {
    const rootDir = join(workspace, '.arch')
    await mkdir(rootDir, { recursive: true })
    const path = join(rootDir, 'flow.mmd')
    await writeFile(path, 'flowchart TD\n  A --> B\n')
    const service = new ArchModelService(ctx)

    const added = await dispatchArchModelRpc(ctx, service, 'addAnnotation', {
      workspaceRoot: workspace,
      path: 'flow.mmd',
      author: 'ai:reviewer',
      kind: 'impl',
      targets: ['A'],
      message: '请实现批注台账',
    })
    expect(added.ok).toBe(true)
    if (added.ok) expect((added.value as Diagram).annotations[0]?.author).toBe('ai:reviewer')

    const replied = await dispatchArchModelRpc(ctx, service, 'replyAnnotation', {
      workspaceRoot: workspace,
      path: 'flow.mmd',
      id: 'r1',
      author: 'ai:implementer',
      message: '已实现',
    })
    expect(replied.ok).toBe(true)
    if (replied.ok) expect((replied.value as Diagram).annotations[0]?.replies).toHaveLength(1)

    const tree = await dispatchArchModelRpc(ctx, service, 'getTree', { workspaceRoot: workspace })
    expect(tree.ok).toBe(true)
    if (tree.ok) expect((tree.value as ArchTree).nodes[0]?.openAnnotations).toBe(1)

    const missing = await dispatchArchModelRpc(ctx, service, 'addAnnotation', {
      workspaceRoot: workspace,
      path: 'missing.mmd',
      kind: 'impl',
      targets: ['A'],
      message: '不存在',
    })
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.error.code).toBe('not-found')
  })
})

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ArchAmbiguityError,
  ArchModelService,
  ArchNoWorkspaceError,
  ArchNotFoundError,
  ArchPathError,
  ReviewLedger,
  RequestBoundary,
  ViewQuery,
  type ArchTree,
  type Diagram,
  type ArchProposalApproveResult,
  type ArchProposalSummary,
  type ProposalLifecycleOperations,
  type RequestOperations,
  type ReviewWriteOperations,
} from '../src/index.ts'

function throwingBoundary(error: Error): RequestBoundary {
  const thrower = async (): Promise<never> => { throw error }
  const operations = {
    getTree: thrower,
    readDiagram: thrower,
    addAnnotation: thrower,
    replyAnnotation: thrower,
    setAnnotationStatus: thrower,
    deleteAnnotation: thrower,
    clearResolvedAnnotations: thrower,
    setEdgeVerdict: thrower,
    approveProposal: thrower,
    discardProposal: thrower,
  } as unknown as RequestOperations
  return new RequestBoundary(operations)
}

describe('RequestBoundary', () => {
  it('validates endpoints and payloads before dispatch and does not resolve workspace roots', async () => {
    const calls: unknown[][] = []
    const operations = {
      getTree: async (...args: unknown[]) => {
        calls.push(args)
        return { rootDir: '/resolved-by-operation', nodes: [] } as ArchTree
      },
      addAnnotation: async (...args: unknown[]) => {
        calls.push(args)
        return { path: 'flow.mmd', kind: 'FLOW', mermaid: '', annotations: [] } as Diagram
      },
    } as unknown as RequestOperations
    const boundary = new RequestBoundary(operations)

    const unknown = await boundary.dispatch('notAnEndpoint', { workspaceRoot: '/workspace' })
    expect(unknown.ok).toBe(false)
    if (!unknown.ok) {
      expect(unknown.error.code).toBe('not-found')
      expect(unknown.error.message).toBe('Unknown arch-model endpoint: notAnEndpoint')
    }

    const missingTarget = await boundary.dispatch('getTree', {})
    expect(missingTarget.ok).toBe(false)
    if (!missingTarget.ok) expect(missingTarget.error.code).toBe('bad-request')

    const missingPath = await boundary.dispatch('getDiagram', { workspaceRoot: '/workspace' })
    expect(missingPath.ok).toBe(false)
    if (!missingPath.ok) expect(missingPath.error.code).toBe('bad-request')
    expect(calls).toHaveLength(0)

    const tree = await boundary.dispatch('getTree', { sessionId: 'session-1' })
    expect(tree.ok).toBe(true)
    expect(calls[0]?.[0]).toEqual({ sessionId: 'session-1' })
    expect(calls[0]?.[1]).toBeUndefined()
    expect(calls[0]?.[2]).toBeUndefined()

    const added = await boundary.dispatch('addAnnotation', {
      workspaceRoot: '/workspace',
      path: 'flow.mmd',
      author: 'ai:reviewer',
      kind: 'impl',
      targets: ['A'],
      message: '检查边界',
      proposalId: 'proposal-1',
    })
    expect(added.ok).toBe(true)
    expect(calls[1]?.[0]).toEqual({ workspaceRoot: '/workspace' })
    expect(calls[1]?.[2]).toEqual({
      author: 'ai:reviewer',
      kind: 'impl',
      targets: ['A'],
      message: '检查边界',
    })
    expect(calls[1]?.[3]).toBe('proposal-1')
  })

  it('maps path, root, missing, ambiguity, no-workspace and unexpected failures into boundary errors', async () => {
    const cases: Array<{
      readonly endpoint: string
      readonly payload: unknown
      readonly error: Error
      readonly code: string
    }> = [
      {
        endpoint: 'getDiagram',
        payload: { workspaceRoot: '/w', path: 'flow.mmd' },
        error: new ArchPathError('bad path'),
        code: 'invalid-path',
      },
      {
        endpoint: 'getDiagram',
        payload: { workspaceRoot: '/w', path: 'flow.mmd' },
        error: new ArchNotFoundError('missing diagram'),
        code: 'not-found',
      },
      {
        endpoint: 'getTree',
        payload: { workspaceRoot: '/w' },
        error: new ArchAmbiguityError('ambiguous roots', ['/w/a/.arch', '/w/b/.arch']),
        code: 'ambiguous',
      },
      {
        endpoint: 'getDiagram',
        payload: { workspaceRoot: '/w', path: 'flow.mmd' },
        error: new ArchNoWorkspaceError(),
        code: 'no-workspace',
      },
      {
        endpoint: 'getTree',
        payload: { workspaceRoot: '/w' },
        error: new Error('disk read failed'),
        code: 'read-failed',
      },
      {
        endpoint: 'addAnnotation',
        payload: { workspaceRoot: '/w', path: 'flow.mmd', kind: 'impl', targets: ['A'], message: 'm' },
        error: new Error('unexpected annotation failure'),
        code: 'bad-request',
      },
      {
        endpoint: 'replyAnnotation',
        payload: { workspaceRoot: '/w', path: 'flow.mmd', id: 'r1', message: 'm' },
        error: new Error('unexpected reply failure'),
        code: 'bad-request',
      },
      {
        endpoint: 'setEdgeVerdict',
        payload: { workspaceRoot: '/w', proposalId: 'p1', edgeId: 'e1', verdict: 'keep' },
        error: new Error('unexpected verdict failure'),
        code: 'bad-request',
      },
      {
        endpoint: 'setAnnotationStatus',
        payload: { workspaceRoot: '/w', path: 'flow.mmd', id: 'r1', status: 'resolved' },
        error: new Error('unexpected status failure'),
        code: 'read-failed',
      },
    ]

    for (const testCase of cases) {
      const result = await throwingBoundary(testCase.error).dispatch(testCase.endpoint, testCase.payload)
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error.code).toBe(testCase.code)
        expect(result.error.message).toBe(testCase.error.message)
      }
    }

    const ambiguous = await throwingBoundary(
      new ArchAmbiguityError('ambiguous roots', ['/w/a/.arch', '/w/b/.arch']),
    ).dispatch('getTree', { workspaceRoot: '/w' })
    expect(ambiguous.ok).toBe(false)
    if (!ambiguous.ok) {
      expect(ambiguous.error.details).toEqual({ candidates: ['/w/a/.arch', '/w/b/.arch'] })
    }
  })

  it('routes annotation write endpoints to an injected ReviewLedger boundary when present', async () => {
    const operationCalls: unknown[][] = []
    const reviewCalls: unknown[][] = []
    const operations = {
      addAnnotation: async (...args: unknown[]) => {
        operationCalls.push(args)
        return { path: 'flow.mmd', kind: 'FLOW', mermaid: '', annotations: [] } as Diagram
      },
    } as unknown as RequestOperations
    const review = {
      addAnnotation: async (...args: unknown[]) => {
        reviewCalls.push(args)
        return { path: 'flow.mmd', kind: 'FLOW', mermaid: 'reviewed', annotations: [] } as Diagram
      },
    } as unknown as ReviewWriteOperations
    const boundary = new RequestBoundary(operations, undefined, review)

    const result = await boundary.dispatch('addAnnotation', {
      workspaceRoot: '/workspace',
      path: 'flow.mmd',
      author: 'ai:reviewer',
      kind: 'impl',
      targets: ['A'],
      message: '经台账写回',
    })
    expect(result.ok).toBe(true)
    expect(operationCalls).toHaveLength(0)
    expect(reviewCalls).toHaveLength(1)
    expect(reviewCalls[0]?.[0]).toEqual({ workspaceRoot: '/workspace' })
    expect(reviewCalls[0]?.[1]).toBe('flow.mmd')
    expect(reviewCalls[0]?.[2]).toMatchObject({
      author: 'ai:reviewer',
      kind: 'impl',
      targets: ['A'],
      message: '经台账写回',
    })
  })

  it('dispatches proposal endpoints directly to an injected ProposalLifecycle face', async () => {
    const operationCalls: unknown[][] = []
    const operations = {
      setEdgeVerdict: async (...args: unknown[]) => {
        operationCalls.push(args)
        throw new Error('service fallback must not be used')
      },
      approveProposal: async (...args: unknown[]) => {
        operationCalls.push(args)
        throw new Error('service fallback must not be used')
      },
      discardProposal: async (...args: unknown[]) => {
        operationCalls.push(args)
        throw new Error('service fallback must not be used')
      },
    } as unknown as RequestOperations
    const lifecycleCalls: Array<{ readonly method: string; readonly args: unknown[] }> = []
    const summary = {
      id: 'p1',
      title: 'proposal',
      status: 'draft',
      strategy: 'model-shift',
      scope: [],
      summary: '',
      complexity: { eliminatedAccidental: [], localizedEssential: [], newAbstractions: [] },
      edgeDecisions: [],
      deletedDiagrams: [],
      modifiedDiagrams: [],
      addedDiagrams: [],
      openAnnotations: 0,
      addedNodes: 0,
      removedNodes: 0,
    } as ArchProposalSummary
    const approveResult = {
      proposalId: 'p1',
      title: 'proposal',
      status: 'approved',
      modifiedDiagrams: [],
      addedDiagrams: [],
      deletedDiagrams: [],
      discardedSiblings: [],
      edgeDecisions: [],
    } as ArchProposalApproveResult
    const lifecycle: ProposalLifecycleOperations = {
      setEdgeVerdict: async (...args) => {
        lifecycleCalls.push({ method: 'setEdgeVerdict', args })
        return summary
      },
      approveProposal: async (...args) => {
        lifecycleCalls.push({ method: 'approveProposal', args })
        return approveResult
      },
      discardProposal: async (...args) => {
        lifecycleCalls.push({ method: 'discardProposal', args })
      },
    }
    const boundary = new RequestBoundary(operations, undefined, undefined, lifecycle)

    const verdict = await boundary.dispatch('setEdgeVerdict', {
      workspaceRoot: '/workspace',
      proposalId: 'p1',
      edgeId: 'e1',
      verdict: 'cut',
    })
    expect(verdict.ok).toBe(true)
    const approved = await boundary.dispatch('approveProposal', {
      workspaceRoot: '/workspace',
      proposalId: 'p1',
    })
    expect(approved.ok).toBe(true)
    const discarded = await boundary.dispatch('discardProposal', {
      workspaceRoot: '/workspace',
      proposalId: 'p1',
    })
    expect(discarded.ok).toBe(true)
    if (discarded.ok) expect(discarded.value).toEqual({ discarded: true })

    expect(operationCalls).toHaveLength(0)
    expect(lifecycleCalls.map(call => call.method)).toEqual([
      'setEdgeVerdict',
      'approveProposal',
      'discardProposal',
    ])
    expect(lifecycleCalls[0]?.args.slice(0, 4)).toEqual([
      { workspaceRoot: '/workspace' },
      'p1',
      'e1',
      'cut',
    ])
    expect(lifecycleCalls[1]?.args.slice(0, 2)).toEqual([
      { workspaceRoot: '/workspace' },
      'p1',
    ])
    expect(lifecycleCalls[2]?.args.slice(0, 2)).toEqual([
      { workspaceRoot: '/workspace' },
      'p1',
    ])
  })
})

describe('RequestBoundary with real ArchModelService', () => {
  let workspace: string
  let ctx: Context
  let service: ArchModelService
  let boundary: RequestBoundary

  beforeEach(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'dsh-arch-request-boundary-'))
    ctx = new Context()
    service = new ArchModelService(ctx)
    expect(service.viewQuery).toBeInstanceOf(ViewQuery)
    expect(service.reviewLedger).toBeInstanceOf(ReviewLedger)
    boundary = new RequestBoundary(service, service.viewQuery, service.reviewLedger)
  })

  afterEach(async () => {
    await ctx.fiber.dispose()
    await rm(workspace, { recursive: true, force: true })
  })

  it('keeps path, root, payload and write failures non-destructive through the real service', async () => {
    const archDir = join(workspace, '.arch')
    const diagramPath = join(archDir, 'context.mmd')
    const original = 'flowchart TD\n  A --> B\n'
    await mkdir(archDir, { recursive: true })
    await writeFile(diagramPath, original)

    const tree = await boundary.dispatch('getTree', { workspaceRoot: workspace })
    expect(tree.ok).toBe(true)
    if (tree.ok) expect((tree.value as ArchTree).nodes[0]?.name).toBe('context.mmd')

    const invalidPayload = await boundary.dispatch('addAnnotation', {
      workspaceRoot: workspace,
      path: 'context.mmd',
      kind: 'impl',
      targets: ['A'],
    })
    expect(invalidPayload.ok).toBe(false)
    if (!invalidPayload.ok) expect(invalidPayload.error.code).toBe('bad-request')
    expect(await readFile(diagramPath, 'utf8')).toBe(original)

    const invalidPath = await boundary.dispatch('getDiagram', {
      workspaceRoot: workspace,
      path: '../escape.mmd',
    })
    expect(invalidPath.ok).toBe(false)
    if (!invalidPath.ok) expect(invalidPath.error.code).toBe('invalid-path')

    const missing = await boundary.dispatch('getDiagram', {
      workspaceRoot: workspace,
      path: 'missing.mmd',
    })
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.error.code).toBe('not-found')

    const invalidWrite = await boundary.dispatch('setAnnotationStatus', {
      workspaceRoot: workspace,
      path: '../escape.mmd',
      id: 'r1',
      status: 'resolved',
    })
    expect(invalidWrite.ok).toBe(false)
    if (!invalidWrite.ok) expect(invalidWrite.error.code).toBe('invalid-path')
    expect(await readFile(diagramPath, 'utf8')).toBe(original)

    const missingReply = await boundary.dispatch('replyAnnotation', {
      workspaceRoot: workspace,
      path: 'context.mmd',
      id: 'missing',
      message: '回复',
    })
    expect(missingReply.ok).toBe(true)
    expect(await readFile(diagramPath, 'utf8')).toBe(original)

    const added = await boundary.dispatch('addAnnotation', {
      workspaceRoot: workspace,
      path: 'context.mmd',
      author: 'ai:reviewer',
      kind: 'impl',
      targets: ['A'],
      message: '待复核',
    })
    expect(added.ok).toBe(true)
    const withAnnotation = await readFile(diagramPath, 'utf8')
    expect(withAnnotation).toContain('author=ai:reviewer')
    expect(withAnnotation).toContain('待复核')

    const missingWrite = await boundary.dispatch('deleteAnnotation', {
      workspaceRoot: workspace,
      path: 'missing.mmd',
      id: 'r1',
    })
    expect(missingWrite.ok).toBe(false)
    if (!missingWrite.ok) expect(missingWrite.error.code).toBe('not-found')
    expect(await readFile(diagramPath, 'utf8')).toBe(withAnnotation)

    const noWorkspace = await boundary.dispatch('getTree', { sessionId: 'session-without-workspace' })
    expect(noWorkspace.ok).toBe(false)
    if (!noWorkspace.ok) expect(noWorkspace.error.code).toBe('no-workspace')

    await rm(archDir, { recursive: true, force: true })
    await mkdir(join(workspace, 'a', '.arch'), { recursive: true })
    await mkdir(join(workspace, 'b', '.arch'), { recursive: true })
    const ambiguous = await boundary.dispatch('getTree', { workspaceRoot: workspace })
    expect(ambiguous.ok).toBe(false)
    if (!ambiguous.ok) {
      expect(ambiguous.error.code).toBe('ambiguous')
      expect(ambiguous.error.message).toContain(join(workspace, 'a', '.arch'))
      expect(ambiguous.error.message).toContain(join(workspace, 'b', '.arch'))
    }
  })

  it('returns an empty tree for a missing modeling root and treats discarding without a root as a successful no-op', async () => {
    const tree = await boundary.dispatch('getTree', { workspaceRoot: workspace })
    expect(tree.ok).toBe(true)
    if (tree.ok) expect((tree.value as ArchTree).nodes).toEqual([])

    const discarded = await boundary.dispatch('discardProposal', { workspaceRoot: workspace })
    expect(discarded.ok).toBe(true)
    if (discarded.ok) expect(discarded.value).toEqual({ discarded: true })

    const noWorkspaceDiscard = await boundary.dispatch('discardProposal', { sessionId: 'session-without-workspace' })
    expect(noWorkspaceDiscard.ok).toBe(true)
  })

  it('uses the real service ProposalLifecycle directly for proposal RPC dispatch', async () => {
    const archDir = join(workspace, '.arch')
    await mkdir(archDir, { recursive: true })
    const directBoundary = new RequestBoundary(
      service,
      service.viewQuery,
      service.reviewLedger,
      service.proposalLifecycle,
    )
    const lifecycleSpy = vi.spyOn(service.proposalLifecycle, 'discardProposal').mockResolvedValue(undefined)
    const serviceSpy = vi.spyOn(service, 'discardProposal')
    const discarded = await directBoundary.dispatch('discardProposal', {
      workspaceRoot: workspace,
      proposalId: 'candidate-1',
    })
    expect(discarded.ok).toBe(true)
    expect(lifecycleSpy).toHaveBeenCalledTimes(1)
    expect(lifecycleSpy.mock.calls[0]?.[0]).toEqual({ workspaceRoot: workspace })
    expect(lifecycleSpy.mock.calls[0]?.[1]).toBe('candidate-1')
    expect(serviceSpy).not.toHaveBeenCalled()
  })
})

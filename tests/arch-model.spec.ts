import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { SkillCandidate, SkillProvider } from '@deepseek-ai/dsh-skill'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ArchAmbiguityError,
  ArchModelService,
  ArchNotFoundError,
  ArchPathError,
  inferDiagramKind,
  WorkspaceStore,
  type ArchLocation,
} from '../src/index.ts'
import {
  appendAnnotationToMermaid,
  appendReplyToMermaid,
  clearResolvedAnnotationsFromMermaid,
  countOpenAnnotations,
  deleteAnnotationFromMermaid,
  parseAnnotations,
  setAnnotationStatusInMermaid,
} from '../src/annotations.ts'
import { computeDiagramDiff } from '../src/git-diff.ts'
import {
  FsArchLocator,
  FsArchModelStore,
  type ArchLocator,
  type ArchModelStore,
} from '../src/store.ts'
import { apply as applyGuide } from '../src/guide.ts'
import { dispatchArchModelRpc, handleArchModelEventsRequest, handleMermaidAssetRequest } from '../src/wire/index.ts'
import { createArchModelWireClient } from '../src/ui/wire-client.ts'
import { ancestorDirs, resolveDiagramLink } from '../src/ui/nav-links.ts'
import { expandTargetTokens, extractNodeIdFromDomId } from '../src/ui/svg-annotations.ts'
import type { ArchTree, Diagram } from '../src/ui/types.ts'

async function waitFor<T>(fn: () => T | undefined, timeoutMs = 2500): Promise<T> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const val = fn()
    if (val !== undefined) return val
    await new Promise(r => setTimeout(r, 25))
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`)
}

describe('dsh-harness-arch-model-bundle', () => {
  let workspace: string
  let ctx: Context

  beforeEach(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'dsh-arch-model-test-'))
    ctx = new Context()
  })

  afterEach(async () => {
    await ctx.fiber.dispose()
    await rm(workspace, { recursive: true, force: true })
  })

  describe('ArchModelStore & path containment', () => {
    it('returns empty list when .arch/ does not exist', async () => {
      const store = new FsArchModelStore()
      expect(await store.listFiles(join(workspace, '.arch'))).toEqual([])
    })

    it('lists nested .mmd diagrams and ignores non-.mmd and dotfiles', async () => {
      await mkdir(join(workspace, '.arch', 'memory', 'team-memory'), { recursive: true })
      await writeFile(join(workspace, '.arch', 'context.mmd'), 'flowchart TD\n  A --> B\n')
      await writeFile(join(workspace, '.arch', 'notes.md'), '# ignore me')
      await writeFile(join(workspace, '.arch', '.hidden.mmd'), 'flowchart TD\n  H --> I\n')
      await writeFile(join(workspace, '.arch', 'memory', 'team-memory', 'flow.mmd'), 'flowchart LR\n  X --> Y\n')

      const store = new FsArchModelStore()
      expect(await store.listFiles(join(workspace, '.arch'))).toEqual([
        'context.mmd',
        'memory/team-memory/flow.mmd',
      ])
    })

    it('reads diagrams relative to .arch/ and strips optional .arch/ prefix', async () => {
      await mkdir(join(workspace, '.arch', 'sub'), { recursive: true })
      await writeFile(join(workspace, '.arch', 'sub', 'domain.mmd'), 'classDiagram\n  class A\n')

      const store = new FsArchModelStore()
      const root = join(workspace, '.arch')
      expect(await store.read(root, 'sub/domain.mmd')).toContain('class A')
      expect(await store.read(root, '.arch/sub/domain.mmd')).toContain('class A')
    })

    it('rejects path traversal, absolute paths, non-.mmd files, and skips every symbolic link', async () => {
      await mkdir(join(workspace, '.arch', 'sub'), { recursive: true })
      const realDiagram = join(workspace, '.arch', 'sub', 'real.mmd')
      await writeFile(realDiagram, 'flowchart TD\n  Real --> Diagram\n')
      const secretPath = join(workspace, 'secret.mmd')
      await writeFile(secretPath, 'flowchart TD\n  Secret --> Out\n')
      await symlink(secretPath, join(workspace, '.arch', 'escape.mmd'))
      await symlink(realDiagram, join(workspace, '.arch', 'inside.mmd'))
      await symlink(join(workspace, '.arch', 'sub'), join(workspace, '.arch', 'linked-dir'))

      const store = new FsArchModelStore()
      const root = join(workspace, '.arch')
      await expect(store.read(root, '../secret.mmd')).rejects.toBeInstanceOf(ArchPathError)
      await expect(store.read(root, '/etc/passwd')).rejects.toBeInstanceOf(ArchPathError)
      await expect(store.read(root, 'readme.md')).rejects.toBeInstanceOf(ArchPathError)
      await expect(store.read(root, 'escape.mmd')).rejects.toBeInstanceOf(ArchNotFoundError)
      await expect(store.read(root, 'inside.mmd')).rejects.toBeInstanceOf(ArchNotFoundError)
      await expect(store.read(root, 'linked-dir/real.mmd')).rejects.toBeInstanceOf(ArchNotFoundError)
      await expect(store.read(root, 'missing.mmd')).rejects.toBeInstanceOf(ArchNotFoundError)
      await expect(store.writeExisting(root, 'inside.mmd', 'flowchart TD\n  Overwrite\n'))
        .rejects.toBeInstanceOf(ArchNotFoundError)
      expect(await store.read(root, 'sub/real.mmd')).toContain('Real --> Diagram')
      // Every symlink is excluded from listFiles, including in-root links and linked directories.
      expect(await store.listFiles(root)).toEqual(['sub/real.mmd'])
    })

    it('skips a symbolic-link modeling root for discovery, enumeration, reads and queries', async () => {
      const outsideRoot = await mkdtemp(join(tmpdir(), 'dsh-arch-root-link-'))
      try {
        await writeFile(join(outsideRoot, 'context.mmd'), 'flowchart TD\n  Outside --> Secret\n')
        await symlink(outsideRoot, join(workspace, '.arch'), 'dir')

        const store = new FsArchModelStore()
        const root = join(workspace, '.arch')
        expect(await store.listFiles(root)).toEqual([])
        await expect(store.read(root, 'context.mmd')).rejects.toBeInstanceOf(ArchNotFoundError)
        await expect(store.writeExisting(root, 'context.mmd', 'flowchart TD\n  Edited --> Out\n'))
          .rejects.toBeInstanceOf(ArchNotFoundError)

        const locator = new FsArchLocator()
        expect(await locator.locate(workspace)).toEqual({
          state: 'ABSENT',
          archRoot: root,
          candidates: [],
        })

        const service = new ArchModelService(ctx)
        expect((await service.getTree({ workspaceRoot: workspace })).nodes).toEqual([])
        await expect(service.readDiagram({ workspaceRoot: workspace }, 'context.mmd'))
          .rejects.toBeInstanceOf(ArchNotFoundError)
      } finally {
        await rm(outsideRoot, { recursive: true, force: true })
      }
    })

    it('emits watch notifications when .arch/ is created or diagrams change', async () => {
      const store = new FsArchModelStore({ debounceMs: 25 })
      let hits = 0
      const stop = store.watch(workspace, () => { hits += 1 })
      try {
        await mkdir(join(workspace, '.arch'), { recursive: true })
        await writeFile(join(workspace, '.arch', 'context.mmd'), 'flowchart TD\n  A --> B\n')
        await waitFor(() => (hits >= 1 ? hits : undefined))

        const beforeEdit = hits
        await writeFile(join(workspace, '.arch', 'context.mmd'), 'flowchart TD\n  A --> C\n')
        await waitFor(() => (hits > beforeEdit ? hits : undefined))
      } finally {
        stop()
      }
    })

    it('auto-discovers .arch/: workspace root first, otherwise shallowest nested match', async () => {
      const locator = new FsArchLocator()
      expect(await locator.locate(workspace)).toEqual({
        state: 'ABSENT',
        archRoot: join(workspace, '.arch'),
        candidates: [],
      })

      await mkdir(join(workspace, 'project', '.arch'), { recursive: true })
      await mkdir(join(workspace, 'other', '.arch'), { recursive: true })
      const ambiguous = await locator.locate(workspace)
      expect(ambiguous.state).toBe('AMBIGUOUS')
      expect(ambiguous.archRoot).toBeNull()
      expect([...ambiguous.candidates].sort()).toEqual([
        join(workspace, 'other', '.arch'),
        join(workspace, 'project', '.arch'),
      ].sort())

      await rm(join(workspace, 'project', '.arch'), { recursive: true, force: true })
      expect(await locator.locate(workspace)).toEqual({
        state: 'FOUND',
        archRoot: join(workspace, 'other', '.arch'),
        candidates: [join(workspace, 'other', '.arch')],
      })

      await mkdir(join(workspace, '.arch'), { recursive: true })
      expect(await locator.locate(workspace)).toEqual({
        state: 'FOUND',
        archRoot: join(workspace, '.arch'),
        candidates: [join(workspace, '.arch')],
      })
    })
  })

  describe('ArchModelService', () => {
    it('builds directory-first tree and infers DiagramKind accurately', async () => {
      await mkdir(join(workspace, '.arch', 'arch-model', 'impl'), { recursive: true })
      await writeFile(join(workspace, '.arch', 'context.mmd'), 'flowchart TD\n  A --> B\n')
      await writeFile(join(workspace, '.arch', 'flow-main.mmd'), 'flowchart LR\n  A --> B\n')
      await writeFile(join(workspace, '.arch', 'arch-model', 'domain.mmd'), 'classDiagram\n  class D\n')
      await writeFile(join(workspace, '.arch', 'arch-model', 'impl', 'seq.mmd'), 'sequenceDiagram\n  A->>B: hi\n')
      await writeFile(join(workspace, '.arch', 'arch-model', 'impl', 'state-lifecycle.mmd'), 'stateDiagram-v2\n  [*] --> Active\n')
      await writeFile(join(workspace, '.arch', 'arch-model', 'impl', 'class.mmd'), 'classDiagram\n  class C\n')
      await writeFile(join(workspace, '.arch', 'arch-model', 'notes.mmd'), 'graph TD\n  N\n')

      const service = new ArchModelService(ctx)
      const tree = await service.getTree(workspace)

      expect(tree.nodes.map(n => `${n.type}:${n.name}`)).toEqual([
        'DIR:arch-model',
        'DIAGRAM:context.mmd',
        'DIAGRAM:flow-main.mmd',
      ])
      expect(inferDiagramKind('context.mmd')).toBe('OVERVIEW')
      expect(inferDiagramKind('flow-main.mmd')).toBe('FLOW')
      expect(inferDiagramKind('arch-model/domain.mmd')).toBe('DOMAIN')
      expect(inferDiagramKind('arch-model/impl/seq.mmd')).toBe('SEQUENCE')
      expect(inferDiagramKind('arch-model/impl/state-lifecycle.mmd')).toBe('STATE')
      expect(inferDiagramKind('arch-model/impl/class.mmd')).toBe('CLASS')
      expect(inferDiagramKind('arch-model/impl/wire/dto.mmd')).toBe('DATA')
      expect(inferDiagramKind('arch-model/impl/dto-protocol.mmd')).toBe('DATA')
      expect(inferDiagramKind('memory/impl/schema-storage.mmd')).toBe('DATA')
      expect(inferDiagramKind('memory/impl/er-entries.mmd')).toBe('DATA')
      expect(inferDiagramKind('arch-model/notes.mmd')).toBe('OTHER')

      const diagram = await service.readDiagram(workspace, 'arch-model/impl/seq.mmd')
      expect(diagram).toEqual({
        path: 'arch-model/impl/seq.mmd',
        kind: 'SEQUENCE',
        mermaid: 'sequenceDiagram\n  A->>B: hi\n',
        annotations: [],
      })
      const stateDiagram = await service.readDiagram(workspace, 'arch-model/impl/state-lifecycle.mmd')
      expect(stateDiagram).toEqual({
        path: 'arch-model/impl/state-lifecycle.mmd',
        kind: 'STATE',
        mermaid: 'stateDiagram-v2\n  [*] --> Active\n',
        annotations: [],
      })
    })

    it('discovers nested .arch/ under the workspace and refuses ambiguous same-depth roots', async () => {
      await mkdir(join(workspace, 'app', '.arch'), { recursive: true })
      await writeFile(join(workspace, 'app', '.arch', 'context.mmd'), 'flowchart TD\n  Nested --> Root\n')
      const service = new ArchModelService(ctx)

      const tree = await service.getTree(workspace)
      expect(tree.rootDir).toBe(join(workspace, 'app', '.arch'))
      expect(tree.nodes.map(n => n.name)).toEqual(['context.mmd'])
      expect((await service.readDiagram(workspace, 'context.mmd')).mermaid).toContain('Nested --> Root')

      await mkdir(join(workspace, 'other', '.arch'), { recursive: true })
      await expect(service.getTree(workspace)).rejects.toBeInstanceOf(ArchAmbiguityError)
      await expect(service.readDiagram(workspace, 'context.mmd')).rejects.toBeInstanceOf(ArchAmbiguityError)
    })
  })

  describe('WorkspaceStore deep module', () => {
    it('validates path syntax before root lookup and resolves tree roots', async () => {
      const workspaceStore = new WorkspaceStore(ctx)
      await expect(workspaceStore.resolveExistingDiagram(workspace, '../escape.mmd'))
        .rejects.toBeInstanceOf(ArchPathError)
      await expect(workspaceStore.resolveExistingDiagram(workspace, 'context.mmd'))
        .rejects.toBeInstanceOf(ArchNotFoundError)
      expect(await workspaceStore.resolveTreeRoot(workspace)).toEqual({
        rootDir: join(workspace, '.arch'),
        location: { state: 'ABSENT', archRoot: join(workspace, '.arch'), candidates: [] },
      })

      await mkdir(join(workspace, 'app', '.arch'), { recursive: true })
      expect(await workspaceStore.resolveTreeRoot(workspace)).toEqual({
        rootDir: join(workspace, 'app', '.arch'),
        location: {
          state: 'FOUND',
          archRoot: join(workspace, 'app', '.arch'),
          candidates: [join(workspace, 'app', '.arch')],
        },
      })
    })

    it('shares one watcher, isolates listener failures, and releases it on the last unsubscribe', async () => {
      let watchCalls = 0
      let stopCalls = 0
      let trigger: (() => void) | undefined
      const rootDir = join(workspace, '.arch')
      const fakeModelStore: ArchModelStore = {
        listFiles: async () => [],
        read: async () => '',
        writeExisting: async () => {},
        watch: (_workspaceRoot, onChange) => {
          watchCalls += 1
          trigger = onChange
          return () => { stopCalls += 1 }
        },
      }
      const fakeLocator: ArchLocator = {
        locate: async (): Promise<ArchLocation> => ({
          state: 'FOUND',
          archRoot: rootDir,
          candidates: [rootDir],
        }),
      }
      const workspaceStore = new WorkspaceStore(ctx, {
        storeFactory: () => fakeModelStore,
        locatorFactory: () => fakeLocator,
      })

      expect(await workspaceStore.resolveWorkspaceRoot({ workspaceRoot: workspace })).toBe(workspace)
      expect(await workspaceStore.resolveWorkspaceRoot({})).toBeUndefined()

      const events: string[] = []
      const stopA = workspaceStore.watch(workspace, (event) => { events.push(event.rootDir) })
      const stopB = workspaceStore.watch(workspace, () => { throw new Error('listener failure') })
      expect(watchCalls).toBe(1)

      expect(trigger).toBeDefined()
      trigger!()
      await waitFor(() => events.length > 0 ? true : undefined)
      expect(events).toEqual([rootDir])

      stopA()
      expect(stopCalls).toBe(0)
      stopB()
      expect(stopCalls).toBe(1)

      const stopC = workspaceStore.watch(workspace, () => {})
      expect(watchCalls).toBe(2)
      stopC()
      expect(stopCalls).toBe(2)
      workspaceStore.dispose()
    })
  })

  describe('ArchModelingGuide (bundled skill)', () => {
    it('registers and serves the packaged arch-modeling SKILL.md', async () => {
      let provider: SkillProvider | undefined
      const fakeCtx = {
        logger: { warn: () => {} },
        effect: (fn: () => unknown) => { fn() },
        skills: {
          registerProvider(factory: (control: { invalidate: () => void }) => SkillProvider) {
            provider = factory({ invalidate: () => {} })
            return () => { provider = undefined }
          },
        },
      } as unknown as Context

      applyGuide(fakeCtx)
      expect(provider).toBeDefined()

      const listed = await provider!.list({})
      expect(listed.complete).toBe(true)
      expect(listed.candidates).toHaveLength(2)

      const modeling = listed.candidates.find(c => c.name === 'arch-modeling')
      const evolve = listed.candidates.find(c => c.name === 'arch-evolve')
      expect(modeling).toBeDefined()
      expect(evolve).toBeDefined()
      expect(modeling!.source).toBe('bundled')
      expect(modeling!.description).toContain('.arch/')
      expect(evolve!.source).toBe('bundled')
      expect(evolve!.description).toContain('.arch/.evolve/')

      const loadedModeling = await provider!.get(modeling!, {})
      expect(loadedModeling).toBeDefined()
      expect(loadedModeling!.content).toContain('# Guided Architecture Modeling')
      expect(loadedModeling!.content).toContain('kind=accidental')

      const loadedEvolve = await provider!.get(evolve!, {})
      expect(loadedEvolve).toBeDefined()
      expect(loadedEvolve!.content).toContain('# First-Principles Architecture Evolution')
      expect(loadedEvolve!.content).toContain('.arch/.evolve/')
    })
  })

  describe('ArchModelWire (RPC + SSE)', () => {
    it('dispatches getTree and getDiagram with proper error codes', async () => {
      await mkdir(join(workspace, '.arch'), { recursive: true })
      await writeFile(join(workspace, '.arch', 'context.mmd'), 'flowchart TD\n  Root --> Leaf\n')
      const service = new ArchModelService(ctx)

      const treeRes = await dispatchArchModelRpc(ctx, service, 'getTree', { workspaceRoot: workspace })
      expect(treeRes.ok).toBe(true)

      const diagRes = await dispatchArchModelRpc(ctx, service, 'getDiagram', {
        workspaceRoot: workspace,
        path: 'context.mmd',
      })
      expect(diagRes.ok).toBe(true)

      const badPath = await dispatchArchModelRpc(ctx, service, 'getDiagram', {
        workspaceRoot: workspace,
        path: '../oops.mmd',
      })
      expect(badPath.ok).toBe(false)
      if (!badPath.ok) expect(badPath.error.code).toBe('invalid-path')

      const missing = await dispatchArchModelRpc(ctx, service, 'getDiagram', {
        workspaceRoot: workspace,
        path: 'does-not-exist.mmd',
      })
      expect(missing.ok).toBe(false)
      if (!missing.ok) expect(missing.error.code).toBe('not-found')

      await rm(join(workspace, '.arch'), { recursive: true, force: true })
      await mkdir(join(workspace, 'a', '.arch'), { recursive: true })
      await mkdir(join(workspace, 'b', '.arch'), { recursive: true })
      const ambiguous = await dispatchArchModelRpc(ctx, service, 'getTree', { workspaceRoot: workspace })
      expect(ambiguous.ok).toBe(false)
      if (!ambiguous.ok) expect(ambiguous.error.code).toBe('ambiguous')
    })

    it('streams initial ready frame and live changed frame over SSE', async () => {
      await mkdir(join(workspace, '.arch'), { recursive: true })
      await writeFile(join(workspace, '.arch', 'context.mmd'), 'flowchart TD\n  A --> B\n')
      const service = new ArchModelService(ctx, {
        storeFactory: () => new FsArchModelStore({ debounceMs: 25 }),
      })

      const ac = new AbortController()
      const req = new Request(`http://127.0.0.1/api/arch-model/events?workspaceRoot=${encodeURIComponent(workspace)}`, {
        signal: ac.signal,
      })
      const res = await handleArchModelEventsRequest(ctx, service, req)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toContain('text/event-stream')

      const reader = res.body!.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      const readUntil = async (marker: string): Promise<string> => {
        const deadline = Date.now() + 2500
        while (Date.now() < deadline) {
          if (buffer.includes(marker)) return buffer
          const { value, done } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
        }
        throw new Error(`Did not receive SSE marker "${marker}". Buffer: ${buffer}`)
      }

      try {
        const first = await readUntil('event: ready')
        expect(first).toContain('context.mmd')

        await writeFile(join(workspace, '.arch', 'domain.mmd'), 'classDiagram\n  class Foo\n')
        const updated = await readUntil('event: changed')
        expect(updated).toContain('domain.mmd')
      } finally {
        ac.abort()
        await reader.cancel()
      }
    })

    it('serves standalone offline mermaid.min.js asset', async () => {
      const res = await handleMermaidAssetRequest()
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toContain('application/javascript')
      const text = await res.text()
      expect(text.length).toBeGreaterThan(100_000)
    })

    it('routes every RPC endpoint through the shared entry guard with stable error mapping', async () => {
      await mkdir(join(workspace, '.arch'), { recursive: true })
      await writeFile(join(workspace, '.arch', 'flow.mmd'), 'flowchart TD\n  A --> B\n')
      const service = new ArchModelService(ctx)

      const unknown = await dispatchArchModelRpc(ctx, service, 'notAnEndpoint', { workspaceRoot: workspace })
      expect(unknown.ok).toBe(false)
      if (!unknown.ok) {
        expect(unknown.error.code).toBe('not-found')
        expect(unknown.error.message).toContain('Unknown arch-model endpoint')
      }

      const invalid = await dispatchArchModelRpc(ctx, service, 'addAnnotation', {
        workspaceRoot: workspace,
        path: 'flow.mmd',
        kind: 'impl',
        targets: ['A'],
      })
      expect(invalid.ok).toBe(false)
      if (!invalid.ok) expect(invalid.error.code).toBe('bad-request')

      const noWorkspace = await dispatchArchModelRpc(ctx, service, 'getTree', {
        sessionId: 'session-without-workspace',
      })
      expect(noWorkspace.ok).toBe(false)
      if (!noWorkspace.ok) expect(noWorkspace.error.code).toBe('no-workspace')

      const added = await dispatchArchModelRpc(ctx, service, 'addAnnotation', {
        workspaceRoot: workspace,
        path: 'flow.mmd',
        kind: 'impl',
        targets: ['A'],
        message: '待按图改码',
      })
      expect(added.ok).toBe(true)
      if (added.ok) expect((added.value as Diagram).annotations[0]?.author).toBe('human')

      const badStatusPath = await dispatchArchModelRpc(ctx, service, 'setAnnotationStatus', {
        workspaceRoot: workspace,
        path: '../escape.mmd',
        id: 'r1',
        status: 'resolved',
      })
      expect(badStatusPath.ok).toBe(false)
      if (!badStatusPath.ok) expect(badStatusPath.error.code).toBe('invalid-path')

      const missingReply = await dispatchArchModelRpc(ctx, service, 'replyAnnotation', {
        workspaceRoot: workspace,
        path: 'missing.mmd',
        id: 'r1',
        message: '回复',
      })
      expect(missingReply.ok).toBe(false)
      if (!missingReply.ok) expect(missingReply.error.code).toBe('not-found')
    })

    it('returns not-found for prototype-key endpoints instead of throwing', async () => {
      const service = new ArchModelService(ctx)
      for (const endpoint of ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf']) {
        const res = await dispatchArchModelRpc(ctx, service, endpoint, { workspaceRoot: workspace })
        expect(res.ok).toBe(false)
        if (!res.ok) {
          expect(res.error.code).toBe('not-found')
          expect(res.error.message).toBe(`Unknown arch-model endpoint: ${endpoint}`)
        }
      }
    })
  })

  describe('Unified diagram root resolution and annotation mutation pipeline', () => {
    it('keeps path validation before root discovery and shares ambiguity/missing classification', async () => {
      const service = new ArchModelService(ctx)

      expect(await service.getTree(workspace)).toEqual({
        rootDir: join(workspace, '.arch'),
        nodes: [],
      })
      await expect(service.readDiagram(workspace, 'context.mmd')).rejects.toBeInstanceOf(ArchNotFoundError)
      await expect(service.addAnnotation(workspace, 'context.mmd', {
        kind: 'design',
        targets: ['diagram'],
        message: '缺失图谱',
      })).rejects.toBeInstanceOf(ArchNotFoundError)

      await mkdir(join(workspace, 'a', '.arch'), { recursive: true })
      await mkdir(join(workspace, 'b', '.arch'), { recursive: true })
      await expect(service.getTree(workspace)).rejects.toBeInstanceOf(ArchAmbiguityError)
      await expect(service.readDiagram(workspace, '../escape.mmd')).rejects.toBeInstanceOf(ArchPathError)
      await expect(service.addAnnotation(workspace, '../escape.mmd', {
        kind: 'design',
        targets: ['diagram'],
        message: '路径非法',
      })).rejects.toBeInstanceOf(ArchPathError)
      await expect(service.readDiagram(workspace, 'context.mmd')).rejects.toBeInstanceOf(ArchAmbiguityError)
      await expect(service.addAnnotation(workspace, 'context.mmd', {
        kind: 'design',
        targets: ['diagram'],
        message: '根歧义',
      })).rejects.toBeInstanceOf(ArchAmbiguityError)
    })

    it('writes through one conditional pipeline only when annotation content actually changes', async () => {
      await mkdir(join(workspace, '.arch'), { recursive: true })
      const original = 'flowchart TD\n  A --> B\n'
      await writeFile(join(workspace, '.arch', 'flow.mmd'), original)
      const store = new FsArchModelStore()
      const writeSpy = vi.spyOn(store, 'writeExisting')
      const service = new ArchModelService(ctx, { storeFactory: () => store })

      const missReply = await service.replyAnnotation(workspace, 'flow.mmd', 'missing', {
        author: 'ai:implementer',
        message: '未命中',
      })
      expect(missReply.mermaid).toBe(original)
      expect(missReply.annotations).toEqual([])
      const missStatus = await service.setAnnotationStatus(workspace, 'flow.mmd', 'missing', 'resolved')
      expect(missStatus.mermaid).toBe(original)
      const missDelete = await service.deleteAnnotation(workspace, 'flow.mmd', 'missing')
      expect(missDelete.mermaid).toBe(original)
      const noResolved = await service.clearResolvedAnnotations(workspace, 'flow.mmd')
      expect(noResolved.mermaid).toBe(original)
      expect(writeSpy).not.toHaveBeenCalled()

      const added = await service.addAnnotation(workspace, 'flow.mmd', {
        author: 'ai:implementer',
        kind: 'impl',
        targets: ['A'],
        message: '按图改码',
      })
      expect(writeSpy).toHaveBeenCalledTimes(1)
      expect(added.annotations[0]?.author).toBe('ai:implementer')
      const id = added.annotations[0]!.id

      await service.setAnnotationStatus(workspace, 'flow.mmd', id, 'resolved')
      expect(writeSpy).toHaveBeenCalledTimes(2)
      await service.setAnnotationStatus(workspace, 'flow.mmd', id, 'resolved')
      expect(writeSpy).toHaveBeenCalledTimes(2)
      await service.clearResolvedAnnotations(workspace, 'flow.mmd')
      expect(writeSpy).toHaveBeenCalledTimes(3)
    })
  })

  describe('Unified wire client annotation mutation', () => {
    it('submits all five annotation operations through one client path with stable payloads', async () => {
      const calls: { channel: string; endpoint: string; payload: unknown }[] = []
      const diagram: Diagram = {
        path: 'flow.mmd',
        kind: 'FLOW',
        mermaid: 'flowchart TD\n  A --> B\n',
        annotations: [],
      }
      const rpc = {
        call: async (channel: string, endpoint: string, payload: unknown) => {
          calls.push({ channel, endpoint, payload })
          return { ok: true, value: diagram }
        },
      } as unknown as Parameters<typeof createArchModelWireClient>[0]
      const client = createArchModelWireClient(rpc)
      const target = { workspaceRoot: '/repo' }

      expect(await client.mutateAnnotation(target, {
        operation: 'add',
        path: 'flow.mmd',
        input: { author: 'ai:implementer', kind: 'impl', targets: ['A'], message: '改码' },
      })).toEqual({ ok: true, value: diagram })
      expect(await client.mutateAnnotation(target, {
        operation: 'reply',
        path: 'flow.mmd',
        id: 'r1',
        input: { author: 'ai:implementer', message: '已改' },
      })).toEqual({ ok: true, value: diagram })
      expect(await client.mutateAnnotation(target, {
        operation: 'set-status',
        path: 'flow.mmd',
        id: 'r1',
        status: 'resolved',
      })).toEqual({ ok: true, value: diagram })
      expect(await client.mutateAnnotation(target, {
        operation: 'delete',
        path: 'flow.mmd',
        id: 'r1',
      })).toEqual({ ok: true, value: diagram })
      expect(await client.mutateAnnotation(target, {
        operation: 'clear-resolved',
        path: 'flow.mmd',
      })).toEqual({ ok: true, value: diagram })

      expect(calls.map(call => `${call.channel}:${call.endpoint}`)).toEqual([
        '/arch-model:addAnnotation',
        '/arch-model:replyAnnotation',
        '/arch-model:setAnnotationStatus',
        '/arch-model:deleteAnnotation',
        '/arch-model:clearResolvedAnnotations',
      ])
      expect(calls[0]?.payload).toEqual({
        workspaceRoot: '/repo',
        path: 'flow.mmd',
        author: 'ai:implementer',
        kind: 'impl',
        targets: ['A'],
        message: '改码',
      })
      expect(calls[1]?.payload).toEqual({
        workspaceRoot: '/repo',
        path: 'flow.mmd',
        id: 'r1',
        author: 'ai:implementer',
        message: '已改',
      })
      expect(calls[2]?.payload).toEqual({
        workspaceRoot: '/repo',
        path: 'flow.mmd',
        id: 'r1',
        status: 'resolved',
      })
      expect(calls[3]?.payload).toEqual({ workspaceRoot: '/repo', path: 'flow.mmd', id: 'r1' })
      expect(calls[4]?.payload).toEqual({ workspaceRoot: '/repo', path: 'flow.mmd' })

      await client.addAnnotation(target, 'flow.mmd', {
        author: 'ai:implementer',
        kind: 'impl',
        targets: ['A'],
        message: '兼容入口',
      })
      expect(calls.at(-1)?.endpoint).toBe('addAnnotation')
      expect(calls.at(-1)?.payload).toEqual({
        workspaceRoot: '/repo',
        path: 'flow.mmd',
        author: 'ai:implementer',
        kind: 'impl',
        targets: ['A'],
        message: '兼容入口',
      })

      const failingRpc = {
        call: async () => ({ ok: false, error: { code: 'invalid-path', message: 'bad path', details: {} } }),
      } as unknown as Parameters<typeof createArchModelWireClient>[0]
      const failingClient = createArchModelWireClient(failingRpc)
      expect(await failingClient.mutateAnnotation(target, {
        operation: 'delete',
        path: '../escape.mmd',
        id: 'r1',
      })).toEqual({ ok: false, error: { code: 'invalid-path', message: 'bad path', details: {} } })
    })
  })

  describe('Diagram link navigation (nav-links)', () => {
    const sampleTree: ArchTree = {
      rootDir: '/repo/.arch',
      nodes: [
        {
          name: 'agent-team',
          path: 'agent-team',
          type: 'DIR',
          children: [
            {
              name: 'impl',
              path: 'agent-team/impl',
              type: 'DIR',
              children: [
                { name: 'seq-cleanup-protocol.mmd', path: 'agent-team/impl/seq-cleanup-protocol.mmd', type: 'DIAGRAM', kind: 'SEQUENCE', children: [] },
                { name: 'state-cleanup.mmd', path: 'agent-team/impl/state-cleanup.mmd', type: 'DIAGRAM', kind: 'STATE', children: [] },
              ],
            },
            { name: 'context.mmd', path: 'agent-team/context.mmd', type: 'DIAGRAM', kind: 'OVERVIEW', children: [] },
            { name: 'domain.mmd', path: 'agent-team/domain.mmd', type: 'DIAGRAM', kind: 'DOMAIN', children: [] },
            { name: 'flow.mmd', path: 'agent-team/flow.mmd', type: 'DIAGRAM', kind: 'FLOW', children: [] },
          ],
        },
        {
          name: 'memory',
          path: 'memory',
          type: 'DIR',
          children: [
            { name: 'domain.mmd', path: 'memory/domain.mmd', type: 'DIAGRAM', kind: 'DOMAIN', children: [] },
            { name: 'flow-injection.mmd', path: 'memory/flow-injection.mmd', type: 'DIAGRAM', kind: 'FLOW', children: [] },
          ],
        },
        { name: 'context.mmd', path: 'context.mmd', type: 'DIAGRAM', kind: 'OVERVIEW', children: [] },
        { name: 'flow-team-delegation.mmd', path: 'flow-team-delegation.mmd', type: 'DIAGRAM', kind: 'FLOW', children: [] },
      ],
    }

    it('resolves explicit relative/root/directory native clicks without suffix or multi-candidate guessing', () => {
      expect(resolveDiagramLink('./impl/seq-cleanup-protocol.mmd', 'agent-team/flow.mmd', sampleTree))
        .toEqual({ kind: 'diagram', path: 'agent-team/impl/seq-cleanup-protocol.mmd' })
      expect(resolveDiagramLink('./impl/state-cleanup.mmd', 'agent-team/flow.mmd', sampleTree))
        .toEqual({ kind: 'diagram', path: 'agent-team/impl/state-cleanup.mmd' })
      expect(resolveDiagramLink('agent-team/context.mmd', 'agent-team/flow.mmd', sampleTree))
        .toEqual({ kind: 'diagram', path: 'agent-team/context.mmd' })
      expect(resolveDiagramLink('../memory/flow-injection.mmd', 'agent-team/flow.mmd', sampleTree))
        .toEqual({ kind: 'diagram', path: 'memory/flow-injection.mmd' })
      expect(resolveDiagramLink('/agent-team/', 'context.mmd', sampleTree))
        .toEqual({ kind: 'diagram', path: 'agent-team/context.mmd' })
      expect(resolveDiagramLink('memory/', 'context.mmd', sampleTree))
        .toEqual({ kind: 'diagram', path: 'memory/domain.mmd' })
      expect(resolveDiagramLink('https://mermaid.js.org', 'context.mmd', sampleTree))
        .toEqual({ kind: 'external', url: 'https://mermaid.js.org' })
      expect(resolveDiagramLink('./impl/does-not-exist.mmd', 'agent-team/flow.mmd', sampleTree))
        .toEqual({ kind: 'missing', rawHref: './impl/does-not-exist.mmd' })
      // e4: no suffix completion, no current-dir-then-root multi-candidate fallback.
      expect(resolveDiagramLink('./impl/state-cleanup', 'agent-team/flow.mmd', sampleTree))
        .toEqual({ kind: 'missing', rawHref: './impl/state-cleanup' })
      expect(resolveDiagramLink('impl/state-cleanup', 'agent-team/flow.mmd', sampleTree))
        .toEqual({ kind: 'missing', rawHref: 'impl/state-cleanup' })
      expect(resolveDiagramLink('./flow-team-delegation.mmd', 'agent-team/flow.mmd', sampleTree))
        .toEqual({ kind: 'missing', rawHref: './flow-team-delegation.mmd' })
    })

    it('computes ancestor directories for auto-expanding collapsed impl/ trees', () => {
      expect(ancestorDirs('context.mmd')).toEqual([])
      expect(ancestorDirs('agent-team/flow.mmd')).toEqual(['agent-team'])
      expect(ancestorDirs('agent-team/impl/seq-cleanup-protocol.mmd')).toEqual(['agent-team', 'agent-team/impl'])
    })

  })

  describe('Inline review annotations (%% @review)', () => {
    it('parses canonical and shorthand annotations and counts open items accurately', () => {
      const mmd = [
        'flowchart TD',
        '  CleanupHire["清理招聘遗留"] --> Done',
        '  CleanupFire["清理开除遗留"] --> Done',
        '',
        '%% @review id=r1 author=ai:verifier kind=commonality status=open targets=CleanupHire,CleanupFire | 两处清理同构，建议抽共性协议',
        '%% @review author=human kind=code-drift targets=@Done | 终态未覆盖失败回退',
        '%% @review id=r9 author=ai:verifier kind=design status=resolved targets=diagram | 已修复',
        '',
      ].join('\n')

      const parsed = parseAnnotations(mmd)
      expect(parsed).toHaveLength(3)
      expect(parsed[0]).toMatchObject({
        id: 'r1',
        author: 'ai:verifier',
        kind: 'commonality',
        status: 'open',
        targets: ['CleanupHire', 'CleanupFire'],
        message: '两处清理同构，建议抽共性协议',
      })
      expect(parsed[1]).toMatchObject({
        id: 'line-6',
        author: 'human',
        kind: 'drift',
        status: 'open',
        targets: ['Done'],
        message: '终态未覆盖失败回退',
      })
      expect(parsed[2]).toMatchObject({
        id: 'r9',
        status: 'resolved',
        targets: ['diagram'],
      })
      expect(countOpenAnnotations(mmd)).toBe(2)
    })

    it('mutates only %% @review trailer lines and restores clean Mermaid EOF on removal', () => {
      const original = 'flowchart TD\n  A["入口"] --> B["处理"]\n'

      const step1 = appendAnnotationToMermaid(original, {
        author: 'human',
        kind: 'commonality',
        targets: ['A', 'B'],
        message: '这两步可合并抽象',
      })
      expect(step1.annotation.id).toBe('r1')
      expect(step1.mermaid.startsWith(original)).toBe(true)
      expect(step1.mermaid).toContain('%% @review id=r1 author=human kind=commonality status=open targets=A,B | 这两步可合并抽象')

      const step2 = appendAnnotationToMermaid(step1.mermaid, {
        author: 'ai:verifier',
        kind: 'drift',
        targets: ['B'],
        message: '与现状实现有偏差',
      })
      expect(step2.annotation.id).toBe('r2')
      expect(parseAnnotations(step2.mermaid)).toHaveLength(2)

      const resolved = setAnnotationStatusInMermaid(step2.mermaid, 'r1', 'resolved')
      expect(resolved.found).toBe(true)
      expect(countOpenAnnotations(resolved.mermaid)).toBe(1)

      const cleared = clearResolvedAnnotationsFromMermaid(resolved.mermaid)
      expect(cleared.removedCount).toBe(1)
      expect(parseAnnotations(cleared.mermaid).map(a => a.id)).toEqual(['r2'])

      const deletedLast = deleteAnnotationFromMermaid(cleared.mermaid, 'r2')
      expect(deletedLast.found).toBe(true)
      expect(deletedLast.mermaid).toBe(original)
    })

    it('propagates open annotation counts to tree nodes and supports RPC annotation lifecycle', async () => {
      await mkdir(join(workspace, '.arch', 'agent-team', 'impl'), { recursive: true })
      await writeFile(join(workspace, '.arch', 'context.mmd'), 'flowchart TD\n  Root --> Sub\n')
      await writeFile(
        join(workspace, '.arch', 'agent-team', 'impl', 'seq-cleanup.mmd'),
        'sequenceDiagram\n  A->>B: clean\n',
      )

      const service = new ArchModelService(ctx)

      // Add annotation via RPC
      const added = await dispatchArchModelRpc(ctx, service, 'addAnnotation', {
        workspaceRoot: workspace,
        path: 'agent-team/impl/seq-cleanup.mmd',
        author: 'human',
        kind: 'drift',
        targets: ['A', '#1'],
        message: '这里缺少失败补偿分支',
      })
      expect(added.ok).toBe(true)

      // Verify tree counts roll up through `impl/` and `agent-team/`
      const tree = await service.getTree(workspace)
      const teamDir = tree.nodes.find(n => n.name === 'agent-team')
      expect(teamDir?.openAnnotations).toBe(1)
      const implDir = teamDir?.children.find(n => n.name === 'impl')
      expect(implDir?.openAnnotations).toBe(1)
      const seqLeaf = implDir?.children.find(n => n.name === 'seq-cleanup.mmd')
      expect(seqLeaf?.openAnnotations).toBe(1)

      // Resolve then clear via RPC
      const resolved = await dispatchArchModelRpc(ctx, service, 'setAnnotationStatus', {
        workspaceRoot: workspace,
        path: 'agent-team/impl/seq-cleanup.mmd',
        id: 'r1',
        status: 'resolved',
      })
      expect(resolved.ok).toBe(true)

      const treeAfterResolve = await service.getTree(workspace)
      expect(treeAfterResolve.nodes.find(n => n.name === 'agent-team')?.openAnnotations).toBeUndefined()

      const cleared = await dispatchArchModelRpc(ctx, service, 'clearResolvedAnnotations', {
        workspaceRoot: workspace,
        path: 'agent-team/impl/seq-cleanup.mmd',
      })
      expect(cleared.ok).toBe(true)
      const finalDiagram = await service.readDiagram(workspace, 'agent-team/impl/seq-cleanup.mmd')
      expect(finalDiagram.annotations).toEqual([])
      expect(finalDiagram.mermaid).toBe('sequenceDiagram\n  A->>B: clean\n')

      // Path traversal / non-existent file protection still holds for annotation RPCs
      const escapeRes = await dispatchArchModelRpc(ctx, service, 'addAnnotation', {
        workspaceRoot: workspace,
        path: '../evil.mmd',
        kind: 'drift',
        targets: ['diagram'],
        message: 'nope',
      })
      expect(escapeRes.ok).toBe(false)
      if (!escapeRes.ok) expect(escapeRes.error.code).toBe('invalid-path')

      const missingRes = await dispatchArchModelRpc(ctx, service, 'addAnnotation', {
        workspaceRoot: workspace,
        path: 'non-existent.mmd',
        kind: 'drift',
        targets: ['diagram'],
        message: 'nope',
      })
      expect(missingRes.ok).toBe(false)
      if (!missingRes.ok) expect(missingRes.error.code).toBe('not-found')
    })

    it('extracts canonical node IDs from Mermaid v11 diagramId-prefixed DOM IDs', () => {
      expect(extractNodeIdFromDomId('arch-mmd-1797844415-1-flowchart-SaveNoCleanup-9', 'arch-mmd-1797844415-1'))
        .toBe('SaveNoCleanup')
      expect(extractNodeIdFromDomId('arch-mmd-1797844415-1-flowchart-SaveNoCleanup-9'))
        .toBe('SaveNoCleanup')
      expect(extractNodeIdFromDomId('arch-mmd-1-classId-ArchitectureView-0', 'arch-mmd-1'))
        .toBe('ArchitectureView')
      expect(extractNodeIdFromDomId('arch-mmd-1-state-Queued-0', 'arch-mmd-1'))
        .toBe('Queued')
      expect(extractNodeIdFromDomId('arch-mmd-1-state-root_start-0', 'arch-mmd-1'))
        .toBeNull()
      expect(extractNodeIdFromDomId('arch-mmd-1-entity-TeamRoster-0', 'arch-mmd-1'))
        .toBe('TeamRoster')
      expect(extractNodeIdFromDomId('flowchart-Node-With-Hyphen-12'))
        .toBe('Node-With-Hyphen')
      expect(expandTargetTokens(['#1-#4', 'NodeA', 'step:6..8']))
        .toEqual(['#1', '#2', '#3', '#4', 'NodeA', '#6', '#7', '#8'])
    })

    it('supports proposal annotations, threaded %% @reply conversations, and cascade cleanup via RPC', async () => {
      await mkdir(join(workspace, '.arch'), { recursive: true })
      const original = 'flowchart TD\n  Proto["共性清理协议"] --> Done["完成"]\n'
      await writeFile(join(workspace, '.arch', 'flow.mmd'), original)

      const service = new ArchModelService(ctx)
      const added = await dispatchArchModelRpc(ctx, service, 'addAnnotation', {
        workspaceRoot: workspace,
        path: 'flow.mmd',
        author: 'ai:architect',
        kind: 'proposal',
        targets: ['Proto'],
        message: '把保存与删除清理合并成共性协议，请复核',
      })
      expect(added.ok).toBe(true)

      const r1 = await dispatchArchModelRpc(ctx, service, 'replyAnnotation', {
        workspaceRoot: workspace,
        path: 'flow.mmd',
        id: 'r1',
        author: 'ai:verifier',
        message: '空角色保存时源码仍会扫描孤儿',
      })
      expect(r1.ok).toBe(true)

      const r2 = await dispatchArchModelRpc(ctx, service, 'replyAnnotation', {
        workspaceRoot: workspace,
        path: 'flow.mmd',
        id: 'r1',
        author: 'human',
        message: '以图为准改代码',
      })
      expect(r2.ok).toBe(true)

      const mid = await service.readDiagram(workspace, 'flow.mmd')
      expect(mid.annotations).toHaveLength(1)
      expect(mid.annotations[0]?.kind).toBe('proposal')
      expect(mid.annotations[0]?.author).toBe('ai:architect')
      expect(mid.annotations[0]?.replies.map(r => `${r.author}:${r.message}`)).toEqual([
        'ai:verifier:空角色保存时源码仍会扫描孤儿',
        'human:以图为准改代码',
      ])

      // Also verify pure helper keeps replies grouped right under their parent annotation.
      const withSecond = appendAnnotationToMermaid(mid.mermaid, {
        author: 'ai:implementer',
        kind: 'drift',
        targets: ['Done'],
        message: '终态需补失败分支',
      })
      const withGroupedReply = appendReplyToMermaid(withSecond.mermaid, 'r1', {
        author: 'ai:后端主程',
        message: '已修复并补单测',
      })
      expect(withGroupedReply.found).toBe(true)
      const groupedParsed = parseAnnotations(withGroupedReply.mermaid)
      expect(groupedParsed[0]?.replies).toHaveLength(3)
      expect(groupedParsed[0]?.replies[2]?.author).toBe('ai:后端主程')
      expect(groupedParsed[1]?.id).toBe('r2')

      // Resolving & clearing removes both %% @review and all child %% @reply lines, restoring clean EOF.
      await dispatchArchModelRpc(ctx, service, 'setAnnotationStatus', {
        workspaceRoot: workspace,
        path: 'flow.mmd',
        id: 'r1',
        status: 'resolved',
      })
      await dispatchArchModelRpc(ctx, service, 'clearResolvedAnnotations', {
        workspaceRoot: workspace,
        path: 'flow.mmd',
      })
      // Verify kind=impl ("待落码") stage-1 → implementer → stage-2 handoff lifecycle.
      const implAdded = await dispatchArchModelRpc(ctx, service, 'addAnnotation', {
        workspaceRoot: workspace,
        path: 'flow.mmd',
        author: 'ai:architect',
        kind: 'impl',
        targets: ['Proto'],
        message: '目标图已收口共性协议，当前代码尚未重构，待按此图合并重复实现',
      })
      expect(implAdded.ok).toBe(true)

      const implApproved = await dispatchArchModelRpc(ctx, service, 'replyAnnotation', {
        workspaceRoot: workspace,
        path: 'flow.mmd',
        id: 'r1',
        author: 'ai:verifier',
        message: '阶段 1 目标设计通过，准予带此待落码批注交实现方改码',
      })
      expect(implApproved.ok).toBe(true)

      const implDone = await dispatchArchModelRpc(ctx, service, 'replyAnnotation', {
        workspaceRoot: workspace,
        path: 'flow.mmd',
        id: 'r1',
        author: 'ai:implementer',
        message: '已按共性协议重构代码并跑通单测，请阶段 2 终审',
      })
      expect(implDone.ok).toBe(true)

      const implMid = await service.readDiagram(workspace, 'flow.mmd')
      expect(implMid.annotations).toHaveLength(1)
      expect(implMid.annotations[0]?.kind).toBe('impl')
      expect(implMid.annotations[0]?.replies).toHaveLength(2)

      // Alias normalization: `todo` / `pending-impl` normalize to `impl`.
      const aliasParsed = parseAnnotations(
        'flowchart TD\n  A --> B\n\n%% @review id=r9 author=ai kind=pending-impl status=open targets=A | 待改码\n',
      )
      expect(aliasParsed[0]?.kind).toBe('impl')

      await dispatchArchModelRpc(ctx, service, 'setAnnotationStatus', {
        workspaceRoot: workspace,
        path: 'flow.mmd',
        id: 'r1',
        status: 'resolved',
      })
      await dispatchArchModelRpc(ctx, service, 'clearResolvedAnnotations', {
        workspaceRoot: workspace,
        path: 'flow.mmd',
      })
      const implCleaned = await service.readDiagram(workspace, 'flow.mmd')
      expect(implCleaned.annotations).toEqual([])
      expect(implCleaned.mermaid).toBe(original)
    })
  })

  describe('Git visual change detection (git-diff)', () => {
    it('computes node-level added/modified/removed diffs while ignoring %% @review comments', () => {
      const base = [
        'flowchart TD',
        '  Start["旧入口"] --> Check["旧校验"]',
        '  Check --> Legacy["待删除旧分支"]',
        '',
      ].join('\n')
      const current = [
        'flowchart TD',
        '  Start["新入口（统一收敛）"] --> Check["旧校验"]',
        '  Check --> Unified["新增共性协议"]',
        '',
        '%% @review id=r1 author=ai:architect kind=proposal status=open targets=Unified | 合并两条重复清理链路',
        '%% @reply to=r1 author=human | 同意该方案',
        '',
      ].join('\n')

      const diff = computeDiagramDiff(base, current)
      expect(diff.fileStatus).toBe('modified')
      expect(diff.nodes).toEqual([
        { id: 'Start', status: 'modified', beforeLabel: '旧入口', afterLabel: '新入口（统一收敛）' },
        { id: 'Unified', status: 'added', afterLabel: '新增共性协议' },
      ])
      expect(diff.removedNodes).toEqual([
        { id: 'Legacy', label: '待删除旧分支' },
      ])
      expect(diff.addedLines).toBeGreaterThan(0)
      expect(diff.removedLines).toBeGreaterThan(0)

      // Adding only %% @review / %% @reply comments must produce `unchanged`.
      const commentOnly = `${base}\n%% @review id=r1 author=human kind=question status=open targets=Start | 这里怎么触发\n`
      expect(computeDiagramDiff(base, commentOnly).fileStatus).toBe('unchanged')

      // erDiagram entity & field diff detection.
      const baseEr = [
        'erDiagram',
        '  TEAM ||--o{ ROLE : owns',
        '  TEAM {',
        '    string team_id PK',
        '    string name',
        '  }',
        '  LEGACY {',
        '    string id PK',
        '  }',
      ].join('\n')
      const curEr = [
        'erDiagram',
        '  TEAM ||--o{ ROLE : owns',
        '  TEAM {',
        '    string team_id PK',
        '    string name',
        '    string status',
        '  }',
        '  AUDIT_LOG {',
        '    string log_id PK',
        '  }',
      ].join('\n')
      const erDiff = computeDiagramDiff(baseEr, curEr)
      expect(erDiff.fileStatus).toBe('modified')
      expect(erDiff.nodes).toEqual([
        { id: 'TEAM', status: 'modified', beforeLabel: 'TEAM', afterLabel: 'TEAM' },
        { id: 'AUDIT_LOG', status: 'added', afterLabel: 'AUDIT_LOG' },
      ])
      expect(erDiff.removedNodes).toEqual([
        { id: 'LEGACY', label: 'LEGACY' },
      ])
    })

    it('detects added/modified diagrams vs Git HEAD without false-flagging comment-only files', async () => {
      const git = (args: string[]): void => {
        execFileSync('git', args, {
          cwd: workspace,
          stdio: 'ignore',
          env: {
            ...process.env,
            GIT_AUTHOR_NAME: 'Test',
            GIT_AUTHOR_EMAIL: 'test@example.com',
            GIT_COMMITTER_NAME: 'Test',
            GIT_COMMITTER_EMAIL: 'test@example.com',
          },
        })
      }

      git(['init'])
      await mkdir(join(workspace, '.arch', 'core'), { recursive: true })
      await writeFile(join(workspace, '.arch', 'context.mmd'), 'flowchart TD\n  A["域A"] --> B["域B"]\n')
      await writeFile(join(workspace, '.arch', 'core', 'flow.mmd'), 'flowchart TD\n  Step1["步骤一"] --> Step2["步骤二"]\n')
      git(['add', '.'])
      git(['commit', '-m', 'init arch'])

      // 1. Add ONLY a %% @review comment on context.mmd -> must NOT show as git modified!
      const service = new ArchModelService(ctx)
      await service.addAnnotation(workspace, 'context.mmd', {
        author: 'human',
        kind: 'question',
        targets: ['A'],
        message: '确认域 A 边界',
      })

      // 2. Modify core/flow.mmd body (change Step2 label + add Step3)
      await writeFile(
        join(workspace, '.arch', 'core', 'flow.mmd'),
        'flowchart TD\n  Step1["步骤一"] --> Step2["步骤二（增强）"]\n  Step2 --> Step3["新增收口"]\n',
      )

      // 3. Add a brand-new untracked diagram
      await writeFile(join(workspace, '.arch', 'core', 'domain.mmd'), 'classDiagram\n  class Policy\n')

      const tree = await service.getTree(workspace)
      expect(tree.gitAvailable).toBe(true)
      expect(tree.changedCount).toBe(2)

      const contextLeaf = tree.nodes.find(n => n.name === 'context.mmd')
      expect(contextLeaf?.gitStatus).toBeUndefined()
      expect(contextLeaf?.openAnnotations).toBe(1)

      const coreDir = tree.nodes.find(n => n.name === 'core')
      expect(coreDir?.changedCount).toBe(2)
      expect(coreDir?.children.find(n => n.name === 'flow.mmd')?.gitStatus).toBe('modified')
      expect(coreDir?.children.find(n => n.name === 'domain.mmd')?.gitStatus).toBe('added')

      const flowDiag = await service.readDiagram(workspace, 'core/flow.mmd')
      expect(flowDiag.diff?.fileStatus).toBe('modified')
      expect(flowDiag.diff?.nodes).toEqual([
        { id: 'Step2', status: 'modified', beforeLabel: '步骤二', afterLabel: '步骤二（增强）' },
        { id: 'Step3', status: 'added', afterLabel: '新增收口' },
      ])

      const contextDiag = await service.readDiagram(workspace, 'context.mmd')
      expect(contextDiag.diff).toBeUndefined()
    })
  })

  describe('Evolution sandbox (.arch/.evolve/) & kind=accidental', () => {
    it('normalizes kind=accidental and aliases (bloat/shuffling/wrapper) via parser and RPC', async () => {
      await mkdir(join(workspace, '.arch'), { recursive: true })
      const raw = [
        'flowchart TD',
        '  A["核心域"] --> Wrap["薄壳管理器"]',
        '%% @review id=r1 author=ai:verifier kind=shuffling status=open targets=Wrap | 仅把旧复杂度搬家包了一层薄壳，未净减复杂度',
        '%% @review id=r2 author=human kind=bloat status=open targets=Wrap | 直接删除这层伪抽象',
        '',
      ].join('\n')
      await writeFile(join(workspace, '.arch', 'flow.mmd'), raw)

      const service = new ArchModelService(ctx)
      const diag = await service.readDiagram(workspace, 'flow.mmd')
      expect(diag.annotations.map(a => a.kind)).toEqual(['accidental', 'accidental'])

      const addRes = await dispatchArchModelRpc(ctx, service, 'addAnnotation', {
        workspaceRoot: workspace,
        path: 'flow.mmd',
        author: 'ai:verifier',
        kind: 'accidental',
        targets: ['Wrap'],
        message: '阶段 2 终审检出实现级复杂度搬家',
      })
      expect(addRes.ok).toBe(true)
      const after = await service.readDiagram(workspace, 'flow.mmd')
      expect(after.annotations).toHaveLength(3)
      expect(after.annotations[2]!.kind).toBe('accidental')
    })

    it('supports sparse overlay proposals, structural diff, copy-on-write annotations, E_edge verdicts, adopt, and discard', async () => {
      // Formal `.arch/` baseline
      await mkdir(join(workspace, '.arch', 'team', 'impl'), { recursive: true })
      await writeFile(
        join(workspace, '.arch', 'context.mmd'),
        'flowchart TD\n  Team["团队域"] --> Store["存储"]\n',
      )
      await writeFile(
        join(workspace, '.arch', 'team', 'flow.mmd'),
        [
          'flowchart TD',
          '  Entry["入口"] --> PreCheck["双写预检"]',
          '  PreCheck --> Legacy["兼容旧格式"]',
          '  Legacy --> Commit["落盘"]',
          '',
        ].join('\n'),
      )
      await writeFile(
        join(workspace, '.arch', 'team', 'impl', 'seq-sweeper.mmd'),
        'sequenceDiagram\n  Sweeper->>Store: 定时清扫孤儿\n',
      )

      // Candidate proposal in `.arch/.evolve/plan-single-sot/`
      const proposalDir = join(workspace, '.arch', '.evolve', 'plan-single-sot')
      await mkdir(join(proposalDir, 'team'), { recursive: true })
      await writeFile(
        join(proposalDir, 'proposal.yml'),
        [
          'title: 推荐方案 · 单一真相源',
          'strategy: model-shift',
          'scope:',
          '  - team',
          'summary: 用单一真相源替换双写缓存，蒸发预检与孤儿清扫',
          'complexity:',
          '  eliminatedAccidental:',
          '    - 消除双写预检与孤儿清扫',
          '  localizedEssential:',
          '    - 写冲突收敛进 Store 单一边界',
          '  newAbstractions: []',
          'edgeDecisions:',
          '  - id: e1',
          '    diagram: team/flow.mmd',
          '    targets: [Legacy]',
          '    rule: 兼容 v1 旧格式热切换',
          '    cost: 额外引入两段降级分支',
          '    verdict: pending',
          'deletedDiagrams:',
          '  - team/impl/seq-sweeper.mmd',
          '',
        ].join('\n'),
      )
      await writeFile(
        join(proposalDir, 'team', 'flow.mmd'),
        [
          'flowchart TD',
          '  Entry["入口"] --> SingleStore["单一真相源原子落盘"]',
          '',
        ].join('\n'),
      )
      await writeFile(
        join(proposalDir, 'team', 'domain.mmd'),
        'classDiagram\n  class StateStore\n',
      )

      const service = new ArchModelService(ctx)

      // 1. Formal tree never leaks `.evolve` into `nodes`, but surfaces `proposals` summary!
      const formalTree = await service.getTree(workspace)
      expect(formalTree.nodes.some(n => n.name === '.evolve')).toBe(false)
      expect(formalTree.proposals).toHaveLength(1)
      const summary = formalTree.proposals![0]!
      expect(summary.id).toBe('plan-single-sot')
      expect(summary.title).toBe('推荐方案 · 单一真相源')
      expect(summary.modifiedDiagrams).toEqual(['team/flow.mmd'])
      expect(summary.addedDiagrams).toEqual(['team/domain.mmd'])
      expect(summary.deletedDiagrams).toEqual(['team/impl/seq-sweeper.mmd'])

      // 2. Overlay tree & diagram read relative to formal `.arch/`
      const overlayTreeRes = await dispatchArchModelRpc(ctx, service, 'getTree', {
        workspaceRoot: workspace,
        proposalId: 'plan-single-sot',
      })
      expect(overlayTreeRes.ok).toBe(true)
      const overlayTree = overlayTreeRes.value as { nodes: readonly { name: string; children: readonly any[] }[]; proposalId?: string }
      expect(overlayTree.proposalId).toBe('plan-single-sot')
      const teamDir = overlayTree.nodes.find(n => n.name === 'team')
      expect(teamDir?.children.find((c: any) => c.name === 'flow.mmd')?.proposalStatus).toBe('modified')
      expect(teamDir?.children.find((c: any) => c.name === 'domain.mmd')?.proposalStatus).toBe('added')
      const implDir = teamDir?.children.find((c: any) => c.name === 'impl')
      expect(implDir?.children.find((c: any) => c.name === 'seq-sweeper.mmd')?.proposalStatus).toBe('deleted')

      const proposalFlow = await service.readDiagram(workspace, 'team/flow.mmd', 'plan-single-sot')
      expect(proposalFlow.proposalStatus).toBe('modified')
      expect(proposalFlow.diff?.baseRef).toBe('current')
      expect(proposalFlow.diff?.removedNodes.map(n => n.id)).toEqual(['PreCheck', 'Legacy', 'Commit'])

      // Unchanged diagram falls back transparently to formal `.arch/`
      const fallbackContext = await service.readDiagram(workspace, 'context.mmd', 'plan-single-sot')
      expect(fallbackContext.proposalStatus).toBe('unchanged')
      expect(fallbackContext.mermaid).toContain('Team["团队域"]')

      // 3. Copy-on-write annotation on proposal never pollutes formal `.arch/`
      await service.addAnnotation(
        workspace,
        'context.mmd',
        { author: 'human', kind: 'question', targets: ['Team'], message: '方案里这个边界需要改吗' },
        'plan-single-sot',
      )
      const formalContextAfter = await service.readDiagram(workspace, 'context.mmd')
      expect(formalContextAfter.annotations).toHaveLength(0)
      const proposalContextAfter = await service.readDiagram(workspace, 'context.mmd', 'plan-single-sot')
      expect(proposalContextAfter.annotations).toHaveLength(1)

      // 4. Persist E_edge verdict directly into proposal.yml via RPC
      const verdictRes = await dispatchArchModelRpc(ctx, service, 'setEdgeVerdict', {
        workspaceRoot: workspace,
        proposalId: 'plan-single-sot',
        edgeId: 'e1',
        verdict: 'cut',
      })
      expect(verdictRes.ok).toBe(true)
      expect((verdictRes.value as any).edgeDecisions[0].verdict).toBe('cut')

      // 5. Path traversal on proposalId is strictly rejected
      const badIdRes = await dispatchArchModelRpc(ctx, service, 'approveProposal', {
        workspaceRoot: workspace,
        proposalId: '../escape',
      })
      expect(badIdRes.ok).toBe(false)
      expect(badIdRes.error?.code).toBe('invalid-path')

      // Create an unchosen sibling draft to verify approve removes unchosen siblings only
      const siblingDir = join(workspace, '.arch', '.evolve', 'plan-alt')
      await mkdir(siblingDir, { recursive: true })
      await writeFile(join(siblingDir, 'context.mmd'), 'flowchart TD\n  Alt --> X\n')

      // Add a diagnostic %% @review on formal `.arch/team/flow.mmd` — approve MUST preserve it!
      await service.addAnnotation(workspace, 'team/flow.mmd', {
        author: 'ai',
        kind: 'accidental',
        targets: ['PreCheck'],
        message: '双写预检属于架构偶发复杂度',
      })

      // 6. Approve locks target M* (`status: approved`), removes unchosen siblings,
      //    and preserves formal `.arch/` + all %% @review annotations + `.arch/.evolve/<id>/` intact!
      const approveRes = await dispatchArchModelRpc(ctx, service, 'approveProposal', {
        workspaceRoot: workspace,
        proposalId: 'plan-single-sot',
      })
      expect(approveRes.ok).toBe(true)
      const approveVal = approveRes.value as {
        status: string
        modifiedDiagrams: string[]
        addedDiagrams: string[]
        deletedDiagrams: string[]
        discardedSiblings: string[]
      }
      expect(approveVal.status).toBe('approved')
      expect(approveVal.modifiedDiagrams).toEqual(['team/flow.mmd'])
      expect(approveVal.addedDiagrams).toEqual(['team/domain.mmd'])
      expect(approveVal.deletedDiagrams).toEqual(['team/impl/seq-sweeper.mmd'])
      expect(approveVal.discardedSiblings).toEqual(['plan-alt'])

      const approvedTree = await service.getTree(workspace)
      expect(approvedTree.proposals).toHaveLength(1)
      expect(approvedTree.proposals?.[0]?.status).toBe('approved')

      // Formal `.arch/` and its %% @review annotation remain completely untouched!
      const formalFlowStillIntact = await service.readDiagram(workspace, 'team/flow.mmd')
      expect(formalFlowStillIntact.mermaid).toContain('PreCheck["双写预检"]')
      expect(formalFlowStillIntact.annotations).toHaveLength(1)
      expect(formalFlowStillIntact.annotations[0]?.kind).toBe('accidental')

      // 7. Live convergence tracking: as formal `.arch/` evolves incrementally to match M*, remaining diffs drop to 0
      await writeFile(join(workspace, '.arch', 'team', 'flow.mmd'), [
        'flowchart TD',
        '  Entry["入口"] --> SingleStore["单一真相源原子落盘"]',
        '',
        '%% @review id=r1 author=ai kind=accidental status=resolved targets=PreCheck | 双写预检属于架构偶发复杂度',
        '',
      ].join('\n'))
      await writeFile(join(workspace, '.arch', 'team', 'domain.mmd'), 'classDiagram\n  class StateStore\n')
      await rm(join(workspace, '.arch', 'team', 'impl', 'seq-sweeper.mmd'))

      const convergedTree = await service.getTree(workspace)
      expect(convergedTree.proposals?.[0]?.status).toBe('approved')
      expect(convergedTree.proposals?.[0]?.modifiedDiagrams).toEqual([])
      expect(convergedTree.proposals?.[0]?.addedDiagrams).toEqual([])
      expect(convergedTree.proposals?.[0]?.deletedDiagrams).toEqual([])

      // 8. Archive / discard cleans `.arch/.evolve/` cleanly without altering formal `.arch/`
      const archiveRes = await dispatchArchModelRpc(ctx, service, 'discardProposal', {
        workspaceRoot: workspace,
        proposalId: 'plan-single-sot',
      })
      expect(archiveRes.ok).toBe(true)
      expect((await service.getTree(workspace)).proposals).toBeUndefined()
      expect((await service.readDiagram(workspace, 'team/flow.mmd')).mermaid).toContain('SingleStore["单一真相源原子落盘"]')
      expect((await service.readDiagram(workspace, 'context.mmd')).mermaid).toContain('Team["团队域"]')
    })
  })
})

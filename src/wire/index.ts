/**
 * Host wire adapter for `ArchModelWire`:
 *   - RPC `/arch-model`: `getTree`, `getDiagram`
 *   - SSE `/api/arch-model/events`: real-time change notifications via `ArchModelService.subscribe()`
 *
 * Both endpoints ride on `ctx.connection` and inherit DSH's trust & cookie authentication.
 * Mirrors `ArchModelWire` in `.arch/arch-model/class.mmd` & `seq.mmd`.
 * @module dsh-harness-arch-model-bundle/wire
 */

import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionRpcResult as RpcResult } from '@deepseek-ai/dsh-client-connection'
import {
  ArchAmbiguityError,
  ArchNotFoundError,
  ArchPathError,
  resolveSessionWorkspaceRoot,
  type ArchModelService,
} from '../index.ts'
import {
  ARCH_MODEL_CHANNEL,
  ARCH_MODEL_EVENTS_PATH,
  ARCH_MODEL_MERMAID_ASSET_PATH,
  addAnnotationPayloadSchema,
  clearResolvedAnnotationsPayloadSchema,
  deleteAnnotationPayloadSchema,
  getDiagramPayloadSchema,
  getTreePayloadSchema,
  replyAnnotationPayloadSchema,
  setAnnotationStatusPayloadSchema,
  type AddAnnotationPayload,
  type ClearResolvedAnnotationsPayload,
  type DeleteAnnotationPayload,
  type GetDiagramPayload,
  type GetTreePayload,
  type ReplyAnnotationPayload,
  type SetAnnotationStatusPayload,
} from './schema.ts'

export {
  ARCH_MODEL_CHANNEL,
  ARCH_MODEL_EVENTS_PATH,
  ARCH_MODEL_MERMAID_ASSET_PATH,
} from './schema.ts'

function ok<T>(value: T): RpcResult<T> {
  return { ok: true, value }
}

function fail<T>(code: string, message: string): RpcResult<T> {
  return { ok: false, error: { code, message, details: {} } }
}

type RpcTarget = {
  readonly sessionId?: string | undefined
  readonly workspaceRoot?: string | undefined
}

type RpcPayloadSchema<TData extends RpcTarget> = {
  safeParse(payload: unknown):
    | { readonly success: true; readonly data: TData }
    | {
      readonly success: false
      readonly error: { readonly issues: readonly { readonly message: string }[] }
    }
}

type UnexpectedFailureMode = 'rethrow' | 'bad-request'

interface RpcEndpointSpec {
  readonly schema: RpcPayloadSchema<RpcTarget>
  readonly mapUnexpectedFailure: UnexpectedFailureMode
  readonly execute: (
    service: ArchModelService,
    workspaceRoot: string,
    data: RpcTarget,
  ) => Promise<unknown>
}

function defineEndpoint<TData extends RpcTarget>(
  schema: RpcPayloadSchema<TData>,
  mapUnexpectedFailure: UnexpectedFailureMode,
  execute: (service: ArchModelService, workspaceRoot: string, data: TData) => Promise<unknown>,
): RpcEndpointSpec {
  return {
    schema: schema as RpcPayloadSchema<RpcTarget>,
    mapUnexpectedFailure,
    execute: async (service, workspaceRoot, data) => await execute(service, workspaceRoot, data as TData),
  }
}

const RPC_ENDPOINTS: ReadonlyMap<string, RpcEndpointSpec> = new Map<string, RpcEndpointSpec>([
  ['getTree', defineEndpoint(
    getTreePayloadSchema as RpcPayloadSchema<GetTreePayload>,
    'rethrow',
    async (service, workspaceRoot) => await service.getTree(workspaceRoot),
  )],
  ['getDiagram', defineEndpoint(
    getDiagramPayloadSchema as RpcPayloadSchema<GetDiagramPayload>,
    'rethrow',
    async (service, workspaceRoot, data) => await service.readDiagram(workspaceRoot, data.path),
  )],
  ['addAnnotation', defineEndpoint(
    addAnnotationPayloadSchema as RpcPayloadSchema<AddAnnotationPayload>,
    'bad-request',
    async (service, workspaceRoot, data) => await service.addAnnotation(workspaceRoot, data.path, {
      author: data.author ?? 'human',
      kind: data.kind,
      targets: data.targets,
      message: data.message,
    }),
  )],
  ['replyAnnotation', defineEndpoint(
    replyAnnotationPayloadSchema as RpcPayloadSchema<ReplyAnnotationPayload>,
    'bad-request',
    async (service, workspaceRoot, data) => await service.replyAnnotation(
      workspaceRoot,
      data.path,
      data.id,
      {
        author: data.author ?? 'human',
        message: data.message,
      },
    ),
  )],
  ['setAnnotationStatus', defineEndpoint(
    setAnnotationStatusPayloadSchema as RpcPayloadSchema<SetAnnotationStatusPayload>,
    'rethrow',
    async (service, workspaceRoot, data) => await service.setAnnotationStatus(
      workspaceRoot,
      data.path,
      data.id,
      data.status,
    ),
  )],
  ['deleteAnnotation', defineEndpoint(
    deleteAnnotationPayloadSchema as RpcPayloadSchema<DeleteAnnotationPayload>,
    'rethrow',
    async (service, workspaceRoot, data) => await service.deleteAnnotation(
      workspaceRoot,
      data.path,
      data.id,
    ),
  )],
  ['clearResolvedAnnotations', defineEndpoint(
    clearResolvedAnnotationsPayloadSchema as RpcPayloadSchema<ClearResolvedAnnotationsPayload>,
    'rethrow',
    async (service, workspaceRoot, data) => await service.clearResolvedAnnotations(
      workspaceRoot,
      data.path,
    ),
  )],
])

async function resolveTargetWorkspaceRoot(
  ctx: Context,
  target: { readonly sessionId?: string | undefined; readonly workspaceRoot?: string | undefined },
  signal?: AbortSignal,
): Promise<string | undefined> {
  if (target.workspaceRoot !== undefined && target.workspaceRoot.length > 0) {
    return target.workspaceRoot
  }
  if (target.sessionId !== undefined && target.sessionId.length > 0) {
    return await resolveSessionWorkspaceRoot(ctx, target.sessionId, signal)
  }
  return undefined
}

function mapRpcFailure(err: unknown, unexpectedFailure: UnexpectedFailureMode): RpcResult<unknown> {
  if (err instanceof ArchPathError) return fail('invalid-path', err.message)
  if (err instanceof ArchNotFoundError) return fail('not-found', err.message)
  if (err instanceof ArchAmbiguityError) return fail('ambiguous', err.message)
  if (unexpectedFailure === 'bad-request') {
    return fail('bad-request', err instanceof Error ? err.message : String(err))
  }
  throw err
}

export class RpcEntryGuard {
  constructor(
    private readonly ctx: Context,
    private readonly service: ArchModelService,
  ) {}

  async dispatch(
    endpoint: string,
    payload: unknown,
    signal?: AbortSignal,
  ): Promise<RpcResult<unknown>> {
    const spec = RPC_ENDPOINTS.get(endpoint)
    if (spec === undefined) {
      return fail('not-found', `Unknown arch-model endpoint: ${endpoint}`)
    }
    const parsed = spec.schema.safeParse(payload)
    if (!parsed.success) {
      return fail('bad-request', parsed.error.issues.map(i => i.message).join('; '))
    }
    const workspaceRoot = await resolveTargetWorkspaceRoot(this.ctx, parsed.data, signal)
    if (workspaceRoot === undefined) {
      return fail('no-workspace', 'Unable to resolve workspace root for this session.')
    }
    try {
      return ok(await spec.execute(this.service, workspaceRoot, parsed.data))
    } catch (err) {
      return mapRpcFailure(err, spec.mapUnexpectedFailure)
    }
  }
}

export async function dispatchArchModelRpc(
  ctx: Context,
  service: ArchModelService,
  endpoint: string,
  payload: unknown,
  signal?: AbortSignal,
): Promise<RpcResult<unknown>> {
  return await new RpcEntryGuard(ctx, service).dispatch(endpoint, payload, signal)
}

function sseFrame(event: string, data: unknown): Uint8Array {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  return new TextEncoder().encode(payload)
}

export async function handleArchModelEventsRequest(
  ctx: Context,
  service: ArchModelService,
  request: Request,
): Promise<Response> {
  const url = new URL(request.url)
  const sessionId = url.searchParams.get('sessionId') ?? undefined
  const workspaceRootParam = url.searchParams.get('workspaceRoot') ?? undefined
  const workspaceRoot = await resolveTargetWorkspaceRoot(
    ctx,
    { sessionId, workspaceRoot: workspaceRootParam },
    request.signal,
  )

  if (workspaceRoot === undefined) {
    return new Response(JSON.stringify({ error: 'Unable to resolve workspace root.' }), {
      status: 400,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    })
  }

  let cleanup: (() => void) | undefined
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false
      const enqueue = (chunk: Uint8Array): void => {
        if (closed) return
        try {
          controller.enqueue(chunk)
        } catch {
          closeAll()
        }
      }

      const sendTree = async (eventName: 'ready' | 'changed'): Promise<void> => {
        if (closed) return
        try {
          const tree = await service.getTree(workspaceRoot)
          enqueue(sseFrame(eventName, { tree, timestamp: Date.now() }))
        } catch (err) {
          if (err instanceof ArchAmbiguityError) {
            enqueue(sseFrame(eventName, {
              error: { code: 'ambiguous', message: err.message },
              timestamp: Date.now(),
            }))
            return
          }
          // Ignore transient read race during rapid edits; next change will reconcile.
        }
      }

      const unsubscribe = service.subscribe(workspaceRoot, () => {
        void sendTree('changed')
      })

      const heartbeat = setInterval(() => {
        enqueue(new TextEncoder().encode(': keepalive\n\n'))
      }, 25_000)

      const closeAll = (): void => {
        if (closed) return
        closed = true
        clearInterval(heartbeat)
        unsubscribe()
        try { controller.close() } catch { /* ignore */ }
      }

      cleanup = closeAll
      request.signal.addEventListener('abort', closeAll, { once: true })
      void sendTree('ready')
    },
    cancel() {
      cleanup?.()
    },
  })

  return new Response(stream, {
    status: 200,
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
    },
  })
}

let cachedMermaidScript: Uint8Array | undefined

function resolveMermaidAssetPath(): string | undefined {
  const candidates = [
    // Bundled runtime (`lib/types/wire/index.js` -> `../../../data/vendor/mermaid.min.js`)
    fileURLToPath(new URL('../../../data/vendor/mermaid.min.js', import.meta.url)),
    // Direct source / Vitest (`src/wire/index.ts` -> `../../data/vendor/mermaid.min.js`)
    fileURLToPath(new URL('../../data/vendor/mermaid.min.js', import.meta.url)),
  ]
  for (const path of candidates) {
    if (existsSync(path)) return path
  }
  return undefined
}

export async function handleMermaidAssetRequest(): Promise<Response> {
  if (cachedMermaidScript === undefined) {
    const assetPath = resolveMermaidAssetPath()
    if (assetPath === undefined) {
      return new Response('mermaid.min.js asset not found', { status: 404 })
    }
    const buf = await readFile(assetPath)
    cachedMermaidScript = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
  }
  const body = cachedMermaidScript.slice().buffer
  return new Response(body, {
    status: 200,
    headers: {
      'content-type': 'application/javascript; charset=utf-8',
      'cache-control': 'public, max-age=86400',
    },
  })
}

export const name = 'arch-model-wire'
export const inject = ['connection', 'webServer', 'archModel'] as const

export function apply(ctx: Context): void {
  const disposeRpc = ctx.connection.rpc.handle(ARCH_MODEL_CHANNEL, async (endpoint, payload, signal) => {
    return await dispatchArchModelRpc(ctx, ctx.archModel, endpoint, payload, signal)
  })

  const disposeSse = ctx.connection.fetch.register({
    path: ARCH_MODEL_EVENTS_PATH,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: request => handleArchModelEventsRequest(ctx, ctx.archModel, request),
  })

  const disposeMermaid = ctx.connection.fetch.register({
    path: ARCH_MODEL_MERMAID_ASSET_PATH,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: () => handleMermaidAssetRequest(),
  })

  ctx.effect(() => async () => {
    await Promise.allSettled([disposeRpc(), disposeSse(), disposeMermaid()])
  })
}

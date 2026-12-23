/**
 * Host wire adapter for `ArchModelWire`:
 *   - RPC `/arch-model`: `getTree`, `getDiagram`
 *   - SSE `/api/arch-model/events`: live selected tree frames via `ArchModelService.viewStream`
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
  type ArchModelService,
} from '../index.ts'
import { RequestBoundary } from '../request-boundary.ts'
import type { ViewStreamFrame, ViewStreamSubscription } from '../view-stream.ts'
import {
  inspectVoiceStatus,
  transcribeVoiceAudio,
  VoiceTranscribeError,
} from '../voice-transcribe.ts'
import {
  ARCH_MODEL_CHANNEL,
  ARCH_MODEL_EVENTS_PATH,
  ARCH_MODEL_MERMAID_ASSET_PATH,
  transcribeAudioPayloadSchema,
} from './schema.ts'

export {
  ARCH_MODEL_CHANNEL,
  ARCH_MODEL_EVENTS_PATH,
  ARCH_MODEL_MERMAID_ASSET_PATH,
} from './schema.ts'

export async function dispatchArchModelRpc(
  ctx: Context,
  service: ArchModelService,
  endpoint: string,
  payload: unknown,
  signal?: AbortSignal,
): Promise<RpcResult<unknown>> {
  if (endpoint === 'getVoiceStatus') {
    return { ok: true, value: inspectVoiceStatus(ctx) }
  }
  if (endpoint === 'transcribeAudio') {
    const parsed = transcribeAudioPayloadSchema.safeParse(payload)
    if (!parsed.success) {
      return {
        ok: false,
        error: {
          code: 'bad-request',
          message: parsed.error.issues[0]?.message ?? 'Invalid voice transcription payload.',
          details: {},
        },
      }
    }
    try {
      const value = await transcribeVoiceAudio(ctx, parsed.data, { signal })
      return { ok: true, value }
    } catch (err) {
      if (err instanceof VoiceTranscribeError) {
        return { ok: false, error: { code: err.code, message: err.message, details: {} } }
      }
      return {
        ok: false,
        error: {
          code: 'voice-failed',
          message: err instanceof Error ? err.message : String(err),
          details: {},
        },
      }
    }
  }
  return await new RequestBoundary(
    service,
    service.viewQuery,
    service.reviewLedger,
    service.proposalLifecycle,
  ).dispatch(endpoint, payload, signal)
}

function sseFrame(event: string, data: unknown): Uint8Array {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  return new TextEncoder().encode(payload)
}

export async function handleArchModelEventsRequest(
  _ctx: Context,
  service: ArchModelService,
  request: Request,
): Promise<Response> {
  const url = new URL(request.url)
  const sessionId = url.searchParams.get('sessionId') ?? undefined
  const workspaceRootParam = url.searchParams.get('workspaceRoot') ?? undefined
  const proposalId = url.searchParams.get('proposalId') ?? undefined

  let workspaceRoot: string | undefined
  try {
    workspaceRoot = await service.resolveWorkspaceRoot(
      { sessionId, workspaceRoot: workspaceRootParam },
      request.signal,
    )
  } catch (err) {
    const code = err instanceof ArchAmbiguityError ? 'ambiguous' : 'no-workspace'
    return new Response(JSON.stringify({
      error: {
        code,
        message: err instanceof Error ? err.message : String(err),
      },
    }), {
      status: 400,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    })
  }

  if (workspaceRoot === undefined) {
    return new Response(JSON.stringify({
      error: { code: 'no-workspace', message: 'Unable to resolve workspace root.' },
    }), {
      status: 400,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    })
  }

  let cleanup: (() => void) | undefined
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false
      let subscription: ViewStreamSubscription | undefined
      const enqueue = (chunk: Uint8Array): void => {
        if (closed) return
        try {
          controller.enqueue(chunk)
        } catch {
          closeAll()
        }
      }
      const enqueueFrame = (frame: ViewStreamFrame): void => {
        enqueue(sseFrame(frame.type, frame))
      }

      const closeAll = (): void => {
        if (closed) return
        closed = true
        subscription?.close()
        subscription = undefined
        try { controller.close() } catch { /* ignore */ }
      }

      cleanup = closeAll
      request.signal.addEventListener('abort', closeAll, { once: true })
      void service.viewStream.open(
        { workspaceRoot },
        {
          ...(proposalId !== undefined ? { proposalId } : {}),
          signal: request.signal,
          onFrame: enqueueFrame,
        },
      ).then((opened) => {
        if (closed) {
          opened.close()
          return
        }
        subscription = opened
      }).catch((err) => {
        if (closed) return
        enqueueFrame({
          type: 'error',
          proposalId: proposalId ?? null,
          tree: null,
          candidateInvalid: false,
          candidateCleared: false,
          error: {
            code: err instanceof ArchAmbiguityError ? 'ambiguous' : 'read-failed',
            message: err instanceof Error ? err.message : String(err),
          },
          timestamp: Date.now(),
        })
      })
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

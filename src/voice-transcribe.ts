/**
 * Hybrid voice transcription adapter on the Host side:
 *   1. Prefers DSH's official `ctx.speechToText` service (DeepSeek Cloud ASR /
 *      local SenseVoice ONNX) when installed and ready.
 *   2. Falls back to any OpenAI `/v1/audio/transcriptions`-compatible endpoint
 *      (local whisper.cpp, faster-whisper-server, FunASR, OpenAI, Groq, etc.)
 *      configured via env vars (`ARCH_MODEL_ASR_URL`, `ARCH_MODEL_ASR_API_KEY`,
 *      `ARCH_MODEL_ASR_MODEL`) or per-request client settings.
 * @module dsh-harness-arch-model-bundle/voice-transcribe
 */

import type { Context } from '@deepseek-ai/cordis'
import type {
  VoiceHostProviderInfo,
  VoiceStatus,
  VoiceTranscribeRequest,
  VoiceTranscribeResult,
} from './dto/voice.ts'

const MAX_AUDIO_BYTES = 10 * 1024 * 1024
const DEFAULT_CUSTOM_MODEL = 'whisper-1'

export type VoiceErrorCode =
  | 'bad-request'
  | 'voice-unconfigured'
  | 'voice-failed'
  | 'voice-cancelled'

export class VoiceTranscribeError extends Error {
  constructor(
    public readonly code: VoiceErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'VoiceTranscribeError'
  }
}

/** Structural duck-type for optional `@deepseek-ai/dsh-experimental-speech-to-text`. */
interface HostSpeechProviderSummary {
  readonly id?: string
  readonly displayName?: string
  readonly name?: string
  readonly location?: string
  readonly state?: string
}

interface HostSpeechToTextService {
  listProviders?: () => readonly HostSpeechProviderSummary[]
  snapshot?: () => {
    readonly providers?: readonly HostSpeechProviderSummary[]
  }
  resolve: (request: {
    readonly audio: Uint8Array
    readonly language?: string
  }) => unknown
  transcribe: (
    spec: unknown,
    signal?: AbortSignal,
  ) => Promise<{ readonly text: string }>
}

function getHostSpeechService(ctx: Context | undefined): HostSpeechToTextService | undefined {
  if (ctx === undefined) return undefined
  const candidate = (ctx as { get?: (name: string) => unknown }).get?.('speechToText')
  if (
    candidate !== null
    && typeof candidate === 'object'
    && typeof (candidate as HostSpeechToTextService).resolve === 'function'
    && typeof (candidate as HostSpeechToTextService).transcribe === 'function'
  ) {
    return candidate as HostSpeechToTextService
  }
  return undefined
}

function extractHostProviders(service: HostSpeechToTextService | undefined): VoiceHostProviderInfo[] {
  if (service === undefined) return []
  try {
    const raw = service.listProviders?.() ?? service.snapshot?.()?.providers ?? []
    return raw
      .filter(p => typeof p.id === 'string' && p.id.length > 0)
      .map(p => ({
        id: p.id!,
        name: p.displayName ?? p.name ?? p.id!,
        ...(p.location !== undefined ? { location: p.location } : {}),
      }))
  } catch {
    return []
  }
}

export function inspectVoiceStatus(
  ctx: Context | undefined,
  env: Record<string, string | undefined> = process.env,
): VoiceStatus {
  const hostSpeech = getHostSpeechService(ctx)
  const providers = extractHostProviders(hostSpeech)
  const envEndpoint = env.ARCH_MODEL_ASR_URL?.trim() ?? ''
  const defaultCustomModel = env.ARCH_MODEL_ASR_MODEL?.trim() || DEFAULT_CUSTOM_MODEL
  return {
    hostSpeechAvailable: hostSpeech !== undefined && providers.length > 0,
    hostSpeechProviders: providers,
    customAsrConfigured: envEndpoint.length > 0,
    defaultCustomModel,
  }
}

function decodeAudioBase64(base64: string): Uint8Array {
  const cleaned = base64.replace(/^data:[^;]+;base64,/, '').trim()
  if (cleaned.length === 0) {
    throw new VoiceTranscribeError('bad-request', 'Empty audio payload.')
  }
  const estimatedBytes = Math.floor((cleaned.length * 3) / 4)
  if (estimatedBytes > MAX_AUDIO_BYTES) {
    throw new VoiceTranscribeError(
      'bad-request',
      `Audio payload exceeds ${Math.round(MAX_AUDIO_BYTES / (1024 * 1024))}MB limit.`,
    )
  }
  const buf = Buffer.from(cleaned, 'base64')
  if (buf.byteLength === 0) {
    throw new VoiceTranscribeError('bad-request', 'Invalid base64 audio payload.')
  }
  if (buf.byteLength > MAX_AUDIO_BYTES) {
    throw new VoiceTranscribeError(
      'bad-request',
      `Audio payload exceeds ${Math.round(MAX_AUDIO_BYTES / (1024 * 1024))}MB limit.`,
    )
  }
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
}

function validateEndpointUrl(raw: string): string {
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new VoiceTranscribeError('bad-request', `Invalid ASR endpoint URL: ${raw}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new VoiceTranscribeError('bad-request', 'ASR endpoint must use http:// or https://.')
  }
  return parsed.toString()
}

function fileExtensionForMime(mimeType: string): string {
  const lower = mimeType.toLowerCase()
  if (lower.includes('wav')) return 'wav'
  if (lower.includes('webm')) return 'webm'
  if (lower.includes('ogg')) return 'ogg'
  if (lower.includes('mpeg') || lower.includes('mp3')) return 'mp3'
  if (lower.includes('mp4') || lower.includes('m4a')) return 'm4a'
  return 'wav'
}

export interface TranscribeVoiceOptions {
  readonly signal?: AbortSignal | undefined
  readonly env?: Record<string, string | undefined> | undefined
  readonly fetchImpl?: typeof fetch | undefined
}

async function transcribeWithHostSpeech(
  service: HostSpeechToTextService,
  audio: Uint8Array,
  language: string | undefined,
  signal: AbortSignal | undefined,
): Promise<VoiceTranscribeResult> {
  try {
    const spec = service.resolve({
      audio,
      ...(language !== undefined && language !== '' && language !== 'auto' ? { language } : {}),
    })
    const result = await service.transcribe(spec, signal)
    return {
      text: (result.text ?? '').trim(),
      provider: 'host',
      providerName: 'DSH Speech',
    }
  } catch (err) {
    if (signal?.aborted) {
      throw new VoiceTranscribeError('voice-cancelled', 'Transcription cancelled.')
    }
    throw new VoiceTranscribeError(
      'voice-failed',
      err instanceof Error ? err.message : String(err),
    )
  }
}

async function transcribeWithCustomAsr(
  endpoint: string,
  apiKey: string | undefined,
  model: string,
  audio: Uint8Array,
  mimeType: string,
  language: string | undefined,
  prompt: string | undefined,
  signal: AbortSignal | undefined,
  fetchImpl: typeof fetch,
): Promise<VoiceTranscribeResult> {
  const url = validateEndpointUrl(endpoint)
  const ext = fileExtensionForMime(mimeType)
  const form = new FormData()
  const copy = new Uint8Array(audio.byteLength)
  copy.set(audio)
  form.append('file', new Blob([copy], { type: mimeType }), `recording.${ext}`)
  form.append('model', model)
  if (language !== undefined && language !== '' && language !== 'auto') {
    form.append('language', language)
  }
  if (prompt !== undefined && prompt.trim().length > 0) {
    form.append('prompt', prompt.trim().slice(0, 1000))
  }

  const headers: Record<string, string> = {}
  if (apiKey !== undefined && apiKey.trim().length > 0) {
    headers.Authorization = `Bearer ${apiKey.trim()}`
  }

  let res: Response
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: form,
      ...(signal !== undefined ? { signal } : {}),
    })
  } catch (err) {
    if (signal?.aborted) {
      throw new VoiceTranscribeError('voice-cancelled', 'Transcription cancelled.')
    }
    throw new VoiceTranscribeError(
      'voice-failed',
      `ASR request failed: ${err instanceof Error ? err.message : String(err)}`,
    )
  }

  const bodyText = await res.text()
  if (!res.ok) {
    const snippet = bodyText.trim().slice(0, 240)
    throw new VoiceTranscribeError(
      'voice-failed',
      `ASR server responded HTTP ${res.status}${snippet ? `: ${snippet}` : ''}`,
    )
  }

  const contentType = res.headers.get('content-type') ?? ''
  if (contentType.includes('application/json') || bodyText.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(bodyText) as { text?: unknown; transcript?: unknown }
      const text = typeof parsed.text === 'string'
        ? parsed.text
        : typeof parsed.transcript === 'string'
          ? parsed.transcript
          : ''
      return {
        text: text.trim(),
        provider: 'custom',
        providerName: model,
      }
    } catch {
      // Fall through to plain text response
    }
  }

  return {
    text: bodyText.trim(),
    provider: 'custom',
    providerName: model,
  }
}

export async function transcribeVoiceAudio(
  ctx: Context | undefined,
  request: VoiceTranscribeRequest,
  options: TranscribeVoiceOptions = {},
): Promise<VoiceTranscribeResult> {
  const env = options.env ?? process.env
  const fetchImpl = options.fetchImpl ?? fetch
  const audio = decodeAudioBase64(request.audioBase64)
  const mimeType = request.mimeType?.trim() || 'audio/wav'
  const language = request.language?.trim() || undefined
  const prompt = request.prompt?.trim() || undefined
  const mode = request.providerMode ?? 'auto'

  const hostSpeech = getHostSpeechService(ctx)
  const hostReady = hostSpeech !== undefined && extractHostProviders(hostSpeech).length > 0

  const customEndpoint = request.customEndpoint?.trim() || env.ARCH_MODEL_ASR_URL?.trim() || ''
  const customApiKey = request.customApiKey?.trim() || env.ARCH_MODEL_ASR_API_KEY?.trim() || undefined
  const customModel = request.customModel?.trim() || env.ARCH_MODEL_ASR_MODEL?.trim() || DEFAULT_CUSTOM_MODEL

  if (mode === 'host') {
    if (!hostReady || hostSpeech === undefined) {
      throw new VoiceTranscribeError(
        'voice-unconfigured',
        'DSH speech-to-text service is not enabled on this host.',
      )
    }
    return await transcribeWithHostSpeech(hostSpeech, audio, language, options.signal)
  }

  if (mode === 'custom') {
    if (!customEndpoint) {
      throw new VoiceTranscribeError(
        'voice-unconfigured',
        'No custom ASR endpoint configured (set endpoint in voice settings or ARCH_MODEL_ASR_URL).',
      )
    }
    return await transcribeWithCustomAsr(
      customEndpoint,
      customApiKey,
      customModel,
      audio,
      mimeType,
      language,
      prompt,
      options.signal,
      fetchImpl,
    )
  }

  // auto mode: prefer DSH native speech service when ready, otherwise custom ASR endpoint.
  if (hostReady && hostSpeech !== undefined) {
    return await transcribeWithHostSpeech(hostSpeech, audio, language, options.signal)
  }
  if (customEndpoint) {
    return await transcribeWithCustomAsr(
      customEndpoint,
      customApiKey,
      customModel,
      audio,
      mimeType,
      language,
      prompt,
      options.signal,
      fetchImpl,
    )
  }

  throw new VoiceTranscribeError(
    'voice-unconfigured',
    'No host speech service or custom ASR endpoint configured.',
  )
}

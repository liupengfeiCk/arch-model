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
import type { Context } from '@deepseek-ai/cordis';
import type { VoiceStatus, VoiceTranscribeRequest, VoiceTranscribeResult } from './dto/voice.ts';
export type VoiceErrorCode = 'bad-request' | 'voice-unconfigured' | 'voice-failed' | 'voice-cancelled';
export declare class VoiceTranscribeError extends Error {
    readonly code: VoiceErrorCode;
    constructor(code: VoiceErrorCode, message: string);
}
export declare function inspectVoiceStatus(ctx: Context | undefined, env?: Record<string, string | undefined>): VoiceStatus;
export interface TranscribeVoiceOptions {
    readonly signal?: AbortSignal | undefined;
    readonly env?: Record<string, string | undefined> | undefined;
    readonly fetchImpl?: typeof fetch | undefined;
}
export declare function transcribeVoiceAudio(ctx: Context | undefined, request: VoiceTranscribeRequest, options?: TranscribeVoiceOptions): Promise<VoiceTranscribeResult>;
//# sourceMappingURL=voice-transcribe.d.ts.map
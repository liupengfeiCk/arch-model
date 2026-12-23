/**
 * Browser audio capture (16 kHz mono PCM16 WAV) and 3-tier hybrid speech
 * transcription hook:
 *   1. DSH Host `speechToText` service (DeepSeek Cloud ASR / local SenseVoice)
 *   2. Custom OpenAI `/v1/audio/transcriptions`-compatible endpoint via Host RPC
 *   3. Browser native `SpeechRecognition` / `webkitSpeechRecognition` fallback
 * @module dsh-harness-arch-model-bundle/ui/voice-recorder
 */
import type { BoardClient } from './BoardClient.ts';
import type { VoiceProviderMode, VoiceStatus } from './types.ts';
export declare const VOICE_CONFIG_STORAGE_KEY = "archModel.voiceConfig.v1";
export declare const TARGET_SAMPLE_RATE = 16000;
export interface VoiceConfig {
    readonly providerMode: VoiceProviderMode;
    readonly customEndpoint: string;
    readonly customApiKey: string;
    readonly customModel: string;
    readonly language: string;
    readonly autoSend: boolean;
}
export declare const DEFAULT_VOICE_CONFIG: VoiceConfig;
export declare function loadVoiceConfig(): VoiceConfig;
export declare function saveVoiceConfig(config: VoiceConfig): void;
export type EffectiveVoiceEngine = 'host' | 'custom' | 'browser' | 'unconfigured';
export declare function resolveEffectiveVoiceEngine(config: VoiceConfig, status: VoiceStatus | null, hasBrowserSpeech: boolean): EffectiveVoiceEngine;
/** Linear-interpolation downsample mono PCM to 16 kHz. */
export declare function downsampleTo16k(samples: Float32Array, sourceRate: number): Float32Array;
/** Encode mono float PCM (-1..1) into a canonical 44-byte header PCM16 WAV buffer. */
export declare function encodePcm16Wav(samples: Float32Array, sampleRate?: number): Uint8Array;
export declare function uint8ArrayToBase64(bytes: Uint8Array): string;
export type VoiceInputPhase = 'idle' | 'recording' | 'transcribing';
export interface UseVoiceInputOptions {
    readonly wire: BoardClient;
    readonly prompt?: string | undefined;
    readonly onTranscript: (text: string, autoSend: boolean) => void;
}
export interface UseVoiceInputState {
    readonly phase: VoiceInputPhase;
    readonly elapsedSec: number;
    readonly interimText: string;
    readonly error: string | null;
    readonly status: VoiceStatus | null;
    readonly config: VoiceConfig;
    readonly effectiveEngine: EffectiveVoiceEngine;
    readonly hasBrowserSpeech: boolean;
    readonly updateConfig: (patch: Partial<VoiceConfig>) => void;
    readonly clearError: () => void;
    readonly start: () => Promise<void>;
    readonly stop: () => void;
    readonly cancel: () => void;
}
export declare function useVoiceInput({ wire, prompt, onTranscript }: UseVoiceInputOptions): UseVoiceInputState;
//# sourceMappingURL=voice-recorder.d.ts.map
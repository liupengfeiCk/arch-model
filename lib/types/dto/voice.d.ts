/**
 * Voice transcription DTOs shared between Host wire and Client companion UI.
 * @module dsh-harness-arch-model-bundle/dto/voice
 */
export type VoiceProviderMode = 'auto' | 'host' | 'custom' | 'browser';
export interface VoiceHostProviderInfo {
    readonly id: string;
    readonly name: string;
    readonly location?: string;
}
export interface VoiceStatus {
    readonly hostSpeechAvailable: boolean;
    readonly hostSpeechProviders: readonly VoiceHostProviderInfo[];
    readonly customAsrConfigured: boolean;
    readonly defaultCustomModel: string;
}
export interface VoiceTranscribeRequest {
    readonly audioBase64: string;
    readonly mimeType?: string | undefined;
    readonly language?: string | undefined;
    readonly prompt?: string | undefined;
    readonly providerMode?: 'auto' | 'host' | 'custom' | undefined;
    readonly customEndpoint?: string | undefined;
    readonly customApiKey?: string | undefined;
    readonly customModel?: string | undefined;
}
export interface VoiceTranscribeResult {
    readonly text: string;
    readonly provider: 'host' | 'custom';
    readonly providerName?: string | undefined;
}
//# sourceMappingURL=voice.d.ts.map
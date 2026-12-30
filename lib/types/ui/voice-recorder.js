/**
 * Browser audio capture (16 kHz mono PCM16 WAV) and 3-tier hybrid speech
 * transcription hook:
 *   1. DSH Host `speechToText` service (DeepSeek Cloud ASR / local SenseVoice)
 *   2. Custom OpenAI `/v1/audio/transcriptions`-compatible endpoint via Host RPC
 *   3. Browser native `SpeechRecognition` / `webkitSpeechRecognition` fallback
 * @module dsh-harness-arch-model-bundle/ui/voice-recorder
 */
import { useCallback, useEffect, useRef, useState } from 'react';
export const VOICE_CONFIG_STORAGE_KEY = 'archModel.voiceConfig.v1';
export const TARGET_SAMPLE_RATE = 16000;
export const DEFAULT_VOICE_CONFIG = {
    providerMode: 'auto',
    customEndpoint: '',
    customApiKey: '',
    customModel: '',
    language: 'zh',
    autoSend: false,
};
export function loadVoiceConfig() {
    if (typeof window === 'undefined' || !window.localStorage)
        return DEFAULT_VOICE_CONFIG;
    try {
        const raw = window.localStorage.getItem(VOICE_CONFIG_STORAGE_KEY);
        if (!raw)
            return DEFAULT_VOICE_CONFIG;
        const parsed = JSON.parse(raw);
        const providerMode = parsed.providerMode === 'host'
            || parsed.providerMode === 'custom'
            || parsed.providerMode === 'browser'
            || parsed.providerMode === 'auto'
            ? parsed.providerMode
            : 'auto';
        const customEndpoint = typeof parsed.customEndpoint === 'string' ? parsed.customEndpoint : '';
        const rawModel = typeof parsed.customModel === 'string' ? parsed.customModel.trim() : '';
        const customModel = customEndpoint.trim().length === 0 && rawModel === 'whisper-1'
            ? ''
            : rawModel;
        return {
            providerMode,
            customEndpoint,
            customApiKey: typeof parsed.customApiKey === 'string' ? parsed.customApiKey : '',
            customModel,
            language: typeof parsed.language === 'string' && parsed.language.trim()
                ? parsed.language
                : DEFAULT_VOICE_CONFIG.language,
            autoSend: parsed.autoSend === true,
        };
    }
    catch {
        return DEFAULT_VOICE_CONFIG;
    }
}
export function saveVoiceConfig(config) {
    if (typeof window === 'undefined' || !window.localStorage)
        return;
    try {
        window.localStorage.setItem(VOICE_CONFIG_STORAGE_KEY, JSON.stringify(config));
    }
    catch {
        // Ignore storage quota errors.
    }
}
export function resolveEffectiveVoiceEngine(config, status, hasBrowserSpeech) {
    const hostReady = status?.hostSpeechAvailable === true;
    const customReady = config.customEndpoint.trim().length > 0 || status?.customAsrConfigured === true;
    if (config.providerMode === 'host')
        return hostReady ? 'host' : 'unconfigured';
    if (config.providerMode === 'custom')
        return customReady ? 'custom' : 'unconfigured';
    if (config.providerMode === 'browser')
        return hasBrowserSpeech ? 'browser' : 'unconfigured';
    if (hostReady)
        return 'host';
    if (customReady)
        return 'custom';
    if (hasBrowserSpeech)
        return 'browser';
    return 'unconfigured';
}
/** Linear-interpolation downsample mono PCM to 16 kHz. */
export function downsampleTo16k(samples, sourceRate) {
    if (sourceRate <= 0 || samples.length === 0)
        return new Float32Array(0);
    if (sourceRate === TARGET_SAMPLE_RATE)
        return samples;
    const ratio = sourceRate / TARGET_SAMPLE_RATE;
    const outLength = Math.max(1, Math.round(samples.length / ratio));
    const out = new Float32Array(outLength);
    for (let i = 0; i < outLength; i++) {
        const srcIdx = i * ratio;
        const lo = Math.floor(srcIdx);
        const hi = Math.min(samples.length - 1, lo + 1);
        const frac = srcIdx - lo;
        out[i] = (samples[lo] ?? 0) * (1 - frac) + (samples[hi] ?? 0) * frac;
    }
    return out;
}
/** Encode mono float PCM (-1..1) into a canonical 44-byte header PCM16 WAV buffer. */
export function encodePcm16Wav(samples, sampleRate = TARGET_SAMPLE_RATE) {
    const dataLength = samples.length * 2;
    const buffer = new ArrayBuffer(44 + dataLength);
    const view = new DataView(buffer);
    const writeAscii = (offset, text) => {
        for (let i = 0; i < text.length; i++)
            view.setUint8(offset + i, text.charCodeAt(i));
    };
    writeAscii(0, 'RIFF');
    view.setUint32(4, 36 + dataLength, true);
    writeAscii(8, 'WAVE');
    writeAscii(12, 'fmt ');
    view.setUint32(16, 16, true); // PCM chunk size
    view.setUint16(20, 1, true); // PCM format
    view.setUint16(22, 1, true); // mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true); // byte rate
    view.setUint16(32, 2, true); // block align
    view.setUint16(34, 16, true); // bits per sample
    writeAscii(36, 'data');
    view.setUint32(40, dataLength, true);
    let offset = 44;
    for (let i = 0; i < samples.length; i++) {
        const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
        view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
        offset += 2;
    }
    return new Uint8Array(buffer);
}
export function uint8ArrayToBase64(bytes) {
    const CHUNK = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += CHUNK) {
        const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
        binary += String.fromCharCode(...slice);
    }
    return btoa(binary);
}
function getBrowserSpeechCtor() {
    if (typeof window === 'undefined')
        return undefined;
    const w = window;
    return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}
function browserSpeechLang(language) {
    if (language === 'en')
        return 'en-US';
    if (language === 'ja')
        return 'ja-JP';
    return 'zh-CN';
}
async function blobToWavOrRawBase64(blob) {
    const rawBuffer = await blob.arrayBuffer();
    const AudioCtx = (typeof window !== 'undefined'
        ? (window.AudioContext ?? window.webkitAudioContext)
        : undefined);
    if (AudioCtx !== undefined) {
        const audioCtx = new AudioCtx();
        try {
            const decoded = await audioCtx.decodeAudioData(rawBuffer.slice(0));
            const length = decoded.length;
            const mono = new Float32Array(length);
            const channels = decoded.numberOfChannels;
            for (let ch = 0; ch < channels; ch++) {
                const data = decoded.getChannelData(ch);
                for (let i = 0; i < length; i++) {
                    mono[i] = (mono[i] ?? 0) + (data[i] ?? 0) / channels;
                }
            }
            const resampled = downsampleTo16k(mono, decoded.sampleRate);
            const wavBytes = encodePcm16Wav(resampled, TARGET_SAMPLE_RATE);
            return { base64: uint8ArrayToBase64(wavBytes), mimeType: 'audio/wav' };
        }
        catch {
            // Fall through to raw encoded audio blob when AudioContext decoding fails.
        }
        finally {
            void audioCtx.close().catch(() => { });
        }
    }
    return {
        base64: uint8ArrayToBase64(new Uint8Array(rawBuffer)),
        mimeType: blob.type || 'audio/webm',
    };
}
export function useVoiceInput({ wire, prompt, onTranscript }) {
    const [phase, setPhase] = useState('idle');
    const [elapsedSec, setElapsedSec] = useState(0);
    const [interimText, setInterimText] = useState('');
    const [error, setError] = useState(null);
    const [permissionDenied, setPermissionDenied] = useState(false);
    const [status, setStatus] = useState(null);
    const [config, setConfig] = useState(() => loadVoiceConfig());
    const hasBrowserSpeech = getBrowserSpeechCtor() !== undefined;
    const effectiveEngine = resolveEffectiveVoiceEngine(config, status, hasBrowserSpeech);
    const onTranscriptRef = useRef(onTranscript);
    onTranscriptRef.current = onTranscript;
    const configRef = useRef(config);
    configRef.current = config;
    const promptRef = useRef(prompt);
    promptRef.current = prompt;
    const timerRef = useRef(null);
    const streamRef = useRef(null);
    const recorderRef = useRef(null);
    const chunksRef = useRef([]);
    const abortRef = useRef(null);
    const recognitionRef = useRef(null);
    const speechFinalRef = useRef('');
    const speechInterimRef = useRef('');
    const cancelledRef = useRef(false);
    useEffect(() => {
        const controller = new AbortController();
        void wire.getVoiceStatus(controller.signal).then((res) => {
            if (!controller.signal.aborted && res.ok && res.value !== undefined) {
                setStatus(res.value);
            }
        }).catch(() => { });
        return () => { controller.abort(); };
    }, [wire]);
    const stopTimer = useCallback(() => {
        if (timerRef.current !== null) {
            clearInterval(timerRef.current);
            timerRef.current = null;
        }
    }, []);
    const releaseMedia = useCallback(() => {
        const stream = streamRef.current;
        streamRef.current = null;
        if (stream !== null) {
            for (const track of stream.getTracks())
                track.stop();
        }
        recorderRef.current = null;
        chunksRef.current = [];
    }, []);
    useEffect(() => () => {
        stopTimer();
        cancelledRef.current = true;
        abortRef.current?.abort();
        try {
            recognitionRef.current?.abort();
        }
        catch { /* ignore */ }
        releaseMedia();
    }, [stopTimer, releaseMedia]);
    const updateConfig = useCallback((patch) => {
        setConfig((prev) => {
            const next = { ...prev, ...patch };
            saveVoiceConfig(next);
            return next;
        });
        setError(null);
    }, []);
    const clearError = useCallback(() => { setError(null); }, []);
    const startTimer = useCallback(() => {
        stopTimer();
        setElapsedSec(0);
        const startedAt = Date.now();
        timerRef.current = setInterval(() => {
            setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
        }, 250);
    }, [stopTimer]);
    const startBrowserRecognition = useCallback(() => {
        const Ctor = getBrowserSpeechCtor();
        if (Ctor === undefined) {
            setError('当前浏览器不支持原生语音识别，请在语音设置中配置自定义 ASR 端点或启用 DSH 语音输入插件。');
            return;
        }
        cancelledRef.current = false;
        speechFinalRef.current = '';
        speechInterimRef.current = '';
        setInterimText('');
        setError(null);
        setPermissionDenied(false);
        const rec = new Ctor();
        rec.continuous = true;
        rec.interimResults = true;
        rec.lang = browserSpeechLang(configRef.current.language);
        rec.onresult = (event) => {
            let finals = '';
            let interims = '';
            for (let i = 0; i < event.results.length; i++) {
                const res = event.results[i];
                const text = res?.[0]?.transcript ?? '';
                if (res?.isFinal)
                    finals += text;
                else
                    interims += text;
            }
            speechFinalRef.current = finals;
            speechInterimRef.current = interims;
            setInterimText(`${finals}${interims}`.trim());
        };
        rec.onerror = (event) => {
            if (cancelledRef.current)
                return;
            const code = event.error ?? 'unknown';
            if (code === 'not-allowed' || code === 'service-not-allowed') {
                setPermissionDenied(true);
                setError('麦克风权限被拒绝，请在浏览器地址栏允许麦克风访问。');
            }
            else if (code === 'network') {
                setError('浏览器语音服务网络不可达（Chrome 依赖 Google 语音服务），建议在语音设置中配置自定义 ASR 端点。');
            }
            else if (code !== 'aborted' && code !== 'no-speech') {
                setError(`浏览器语音识别失败：${code}`);
            }
        };
        rec.onend = () => {
            stopTimer();
            recognitionRef.current = null;
            const transcript = `${speechFinalRef.current}${speechInterimRef.current}`.trim();
            setInterimText('');
            setPhase('idle');
            if (!cancelledRef.current && transcript.length > 0) {
                onTranscriptRef.current(transcript, configRef.current.autoSend);
            }
        };
        recognitionRef.current = rec;
        setPhase('recording');
        startTimer();
        try {
            rec.start();
        }
        catch (err) {
            stopTimer();
            recognitionRef.current = null;
            setPhase('idle');
            setError(`无法启动浏览器语音识别：${err instanceof Error ? err.message : String(err)}`);
        }
    }, [startTimer, stopTimer]);
    const startMediaRecording = useCallback(async (engine) => {
        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
            setError('当前浏览器不支持麦克风录音（需要 localhost 或 HTTPS 环境）。');
            return;
        }
        cancelledRef.current = false;
        setInterimText('');
        setError(null);
        setPermissionDenied(false);
        let stream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({
                audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
            });
        }
        catch (err) {
            const name = err instanceof DOMException ? err.name : '';
            if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
                setPermissionDenied(true);
            }
            setError(`无法访问麦克风：${err instanceof Error ? err.message : String(err)}`);
            return;
        }
        streamRef.current = stream;
        chunksRef.current = [];
        const recorder = new MediaRecorder(stream);
        recorderRef.current = recorder;
        recorder.ondataavailable = (ev) => {
            if (ev.data.size > 0)
                chunksRef.current.push(ev.data);
        };
        recorder.onstop = () => {
            stopTimer();
            const chunks = chunksRef.current;
            const mime = recorder.mimeType || 'audio/webm';
            releaseMedia();
            if (cancelledRef.current || chunks.length === 0) {
                setPhase('idle');
                return;
            }
            setPhase('transcribing');
            const blob = new Blob(chunks, { type: mime });
            const controller = new AbortController();
            abortRef.current = controller;
            void (async () => {
                try {
                    const encoded = await blobToWavOrRawBase64(blob);
                    if (controller.signal.aborted)
                        return;
                    const cfg = configRef.current;
                    const activePrompt = promptRef.current?.trim();
                    const res = await wire.transcribeAudio({
                        audioBase64: encoded.base64,
                        mimeType: encoded.mimeType,
                        language: cfg.language,
                        ...(activePrompt ? { prompt: activePrompt } : {}),
                        providerMode: engine,
                        ...(cfg.customEndpoint.trim() ? { customEndpoint: cfg.customEndpoint.trim() } : {}),
                        ...(cfg.customApiKey.trim() ? { customApiKey: cfg.customApiKey.trim() } : {}),
                        ...(cfg.customModel.trim() ? { customModel: cfg.customModel.trim() } : {}),
                    }, controller.signal);
                    if (controller.signal.aborted)
                        return;
                    if (!res.ok || res.value === undefined) {
                        setError(res.error?.message ?? '语音转写失败。');
                    }
                    else if (res.value.text.trim().length > 0) {
                        onTranscriptRef.current(res.value.text.trim(), cfg.autoSend);
                    }
                    else {
                        setError('未识别到有效语音内容。');
                    }
                }
                catch (err) {
                    if (!controller.signal.aborted) {
                        setError(`语音转写异常：${err instanceof Error ? err.message : String(err)}`);
                    }
                }
                finally {
                    if (abortRef.current === controller)
                        abortRef.current = null;
                    setPhase('idle');
                }
            })();
        };
        setPhase('recording');
        startTimer();
        recorder.start(250);
    }, [releaseMedia, startTimer, stopTimer, wire]);
    const start = useCallback(async () => {
        if (phase !== 'idle')
            return;
        if (effectiveEngine === 'unconfigured') {
            setError('尚未配置可用的语音识别引擎：请在语音设置中填写自定义 ASR 端点，或启用 DSH 语音输入插件。');
            return;
        }
        if (effectiveEngine === 'browser') {
            startBrowserRecognition();
            return;
        }
        await startMediaRecording(effectiveEngine);
    }, [effectiveEngine, phase, startBrowserRecognition, startMediaRecording]);
    const stop = useCallback(() => {
        if (phase !== 'recording')
            return;
        if (recognitionRef.current !== null) {
            try {
                recognitionRef.current.stop();
            }
            catch { /* ignore */ }
            return;
        }
        if (recorderRef.current !== null && recorderRef.current.state !== 'inactive') {
            recorderRef.current.stop();
        }
    }, [phase]);
    const cancel = useCallback(() => {
        cancelledRef.current = true;
        stopTimer();
        abortRef.current?.abort();
        abortRef.current = null;
        if (recognitionRef.current !== null) {
            try {
                recognitionRef.current.abort();
            }
            catch { /* ignore */ }
            recognitionRef.current = null;
        }
        if (recorderRef.current !== null && recorderRef.current.state !== 'inactive') {
            try {
                recorderRef.current.stop();
            }
            catch { /* ignore */ }
        }
        releaseMedia();
        setInterimText('');
        setPhase('idle');
    }, [releaseMedia, stopTimer]);
    return {
        phase,
        elapsedSec,
        interimText,
        error,
        permissionDenied,
        status,
        config,
        effectiveEngine,
        hasBrowserSpeech,
        updateConfig,
        clearError,
        start,
        stop,
        cancel,
    };
}

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import {
  inspectVoiceStatus,
  transcribeVoiceAudio,
  VoiceTranscribeError,
} from '../src/voice-transcribe.ts'
import { dispatchArchModelRpc } from '../src/wire/index.ts'
import type { ArchModelService } from '../src/service.ts'
import {
  DEFAULT_VOICE_CONFIG,
  downsampleTo16k,
  encodePcm16Wav,
  resolveEffectiveVoiceEngine,
  uint8ArrayToBase64,
} from '../src/ui/voice-recorder.ts'
import {
  AgentChatDock,
  buildDiagramVoicePrompt,
  composeDiagramChatPrompt,
  splitDiagramContextHeader,
} from '../src/ui/AgentChatDock.tsx'
import { BoardClient } from '../src/ui/BoardClient.ts'
import { zh, type ArchModelLocaleKey } from '../src/ui/locales.ts'

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

const t = (key: ArchModelLocaleKey): string => zh[key]

describe('voice-transcribe (Host hybrid ASR)', () => {
  it('inspects host speechToText service and env fallback accurately', () => {
    const mockCtx = {
      get: (name: string) => (name === 'speechToText'
        ? {
            listProviders: () => [{ id: 'sensevoice-local', displayName: 'SenseVoice Local', location: 'host-local' }],
            resolve: vi.fn(),
            transcribe: vi.fn(),
          }
        : undefined),
    } as unknown as Context

    const status = inspectVoiceStatus(mockCtx, {
      ARCH_MODEL_ASR_URL: 'http://127.0.0.1:8080/v1/audio/transcriptions',
      ARCH_MODEL_ASR_MODEL: 'sensevoice',
    })
    expect(status.hostSpeechAvailable).toBe(true)
    expect(status.hostSpeechProviders).toEqual([
      { id: 'sensevoice-local', name: 'SenseVoice Local', location: 'host-local' },
    ])
    expect(status.customAsrConfigured).toBe(true)
    expect(status.defaultCustomModel).toBe('sensevoice')
  })

  it('prefers host speechToText in auto mode when ready', async () => {
    const resolve = vi.fn(() => ({ provider: 'deepseek-asr' }))
    const transcribe = vi.fn(async () => ({ text: '  把这两个节点合并  ' }))
    const mockCtx = {
      get: (name: string) => (name === 'speechToText'
        ? {
            listProviders: () => [{ id: 'deepseek-asr', displayName: 'DeepSeek Cloud' }],
            resolve,
            transcribe,
          }
        : undefined),
    } as unknown as Context

    const wav = encodePcm16Wav(new Float32Array([0, 0.25, -0.25, 0]), 16000)
    const res = await transcribeVoiceAudio(mockCtx, {
      audioBase64: uint8ArrayToBase64(wav),
      language: 'zh',
    }, { env: {} })

    expect(resolve).toHaveBeenCalledTimes(1)
    expect(transcribe).toHaveBeenCalledTimes(1)
    expect(res).toEqual({
      text: '把这两个节点合并',
      provider: 'host',
      providerName: 'DSH Speech',
    })
  })

  it('forwards multipart audio to custom OpenAI-compatible ASR endpoint', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('http://127.0.0.1:8080/v1/audio/transcriptions')
      expect(init?.method).toBe('POST')
      expect((init?.headers as Record<string, string>)?.Authorization).toBe('Bearer sk-test')
      expect(init?.body).toBeInstanceOf(FormData)
      const form = init?.body as FormData
      expect(form.get('model')).toBe('whisper-large-v3')
      expect(form.get('language')).toBe('zh')
      expect(form.get('prompt')).toBe('AgentChatDock, BoardClient, SSE')
      return new Response(JSON.stringify({ text: '检查这个状态机闭环' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    })

    const wav = encodePcm16Wav(new Float32Array([0.1, -0.1]), 16000)
    const res = await transcribeVoiceAudio(undefined, {
      audioBase64: uint8ArrayToBase64(wav),
      providerMode: 'custom',
      customEndpoint: 'http://127.0.0.1:8080/v1/audio/transcriptions',
      customApiKey: 'sk-test',
      customModel: 'whisper-large-v3',
      language: 'zh',
      prompt: 'AgentChatDock, BoardClient, SSE',
    }, { env: {}, fetchImpl: fetchMock as unknown as typeof fetch })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(res).toEqual({
      text: '检查这个状态机闭环',
      provider: 'custom',
      providerName: 'whisper-large-v3',
    })
  })

  it('throws voice-unconfigured when neither host speech nor custom endpoint exists', async () => {
    const wav = encodePcm16Wav(new Float32Array([0.1, 0.2]), 16000)
    await expect(
      transcribeVoiceAudio(undefined, { audioBase64: uint8ArrayToBase64(wav) }, { env: {} }),
    ).rejects.toMatchObject({
      name: 'VoiceTranscribeError',
      code: 'voice-unconfigured',
    } satisfies Partial<VoiceTranscribeError>)
  })

  it('dispatches getVoiceStatus over /arch-model wire without workspace target', async () => {
    const mockCtx = { get: () => undefined } as unknown as Context
    const res = await dispatchArchModelRpc(
      mockCtx,
      {} as ArchModelService,
      'getVoiceStatus',
      {},
    )
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect((res.value as { hostSpeechAvailable: boolean }).hostSpeechAvailable).toBe(false)
    }
  })
})

describe('voice-recorder (PCM16 WAV + engine priority)', () => {
  it('downsamples and encodes valid 16kHz mono PCM16 WAV header', () => {
    const src = new Float32Array(4800) // 0.1s @ 48kHz
    for (let i = 0; i < src.length; i++) src[i] = Math.sin(i * 0.05)
    const down = downsampleTo16k(src, 48000)
    expect(down.length).toBe(1600)

    const wav = encodePcm16Wav(down, 16000)
    expect(wav.byteLength).toBe(44 + 1600 * 2)
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
    expect(String.fromCharCode(wav[0]!, wav[1]!, wav[2]!, wav[3]!)).toBe('RIFF')
    expect(String.fromCharCode(wav[8]!, wav[9]!, wav[10]!, wav[11]!)).toBe('WAVE')
    expect(view.getUint16(20, true)).toBe(1) // PCM
    expect(view.getUint16(22, true)).toBe(1) // mono
    expect(view.getUint32(24, true)).toBe(16000) // sampleRate
    expect(view.getUint16(34, true)).toBe(16) // 16-bit
  })

  it('resolves engine priority host -> custom -> browser -> unconfigured in auto mode', () => {
    const noHost = { hostSpeechAvailable: false, hostSpeechProviders: [], customAsrConfigured: false, defaultCustomModel: 'whisper-1' }
    const withHost = { ...noHost, hostSpeechAvailable: true }
    const withCustom = { ...DEFAULT_VOICE_CONFIG, customEndpoint: 'http://127.0.0.1:8080/v1/audio/transcriptions' }

    expect(resolveEffectiveVoiceEngine(DEFAULT_VOICE_CONFIG, withHost, true)).toBe('host')
    expect(resolveEffectiveVoiceEngine(withCustom, noHost, true)).toBe('custom')
    expect(resolveEffectiveVoiceEngine(DEFAULT_VOICE_CONFIG, noHost, true)).toBe('browser')
    expect(resolveEffectiveVoiceEngine(DEFAULT_VOICE_CONFIG, noHost, false)).toBe('unconfigured')
  })
})

describe('AgentChatDock (companion main-agent conversation)', () => {
  it('composes and splits diagram context header cleanly', () => {
    const prompt = composeDiagramChatPrompt(
      '把这两个服务合并一下',
      {
        diagramPath: 'arch-model/context.mmd',
        selectedTargets: ['ViewQuery', 'ViewStream'],
        activeProposalId: 'clean-boundaries',
      },
      true,
    )
    expect(prompt).toBe(
      '[架构视图上下文: .arch/arch-model/context.mmd | 演进方案: clean-boundaries | 选中节点: ViewQuery, ViewStream]\n把这两个服务合并一下',
    )

    const split = splitDiagramContextHeader(prompt)
    expect(split.contextTag).toBe('.arch/arch-model/context.mmd | 演进方案: clean-boundaries | 选中节点: ViewQuery, ViewStream')
    expect(split.body).toBe('把这两个服务合并一下')

    expect(
      composeDiagramChatPrompt('普通提问', { diagramPath: 'context.mmd', selectedTargets: [], activeProposalId: null }, false),
    ).toBe('普通提问')
  })

  it('extracts deduplicated diagram node & technical hotwords for ASR prompt', () => {
    const prompt = buildDiagramVoicePrompt({
      diagramPath: 'arch-model/context.mmd',
      selectedTargets: ['AgentChatDock'],
      activeProposalId: null,
      diagramMermaid: [
        'flowchart TD',
        '  %% @review comment ignored',
        '  subgraph ViewLayer["UI 视图层"]',
        '    AgentChatDock["伴随对话栏"]',
        '    BoardClient["SSE 客户端"]',
        '  end',
        '  AgentChatDock --> BoardClient',
      ].join('\n'),
    })
    expect(prompt).toContain('AgentChatDock')
    expect(prompt).toContain('BoardClient')
    expect(prompt).toContain('SSE')
    expect(prompt).toContain('context.mmd')
    expect(prompt).not.toContain('flowchart')
    expect(prompt).not.toContain('subgraph')
  })

  it('renders live transcript, attaches selected diagram node context on send, and exposes stop while running', async () => {
    const rpcCall = vi.fn(async () => ({
      ok: true as const,
      value: { hostSpeechAvailable: false, hostSpeechProviders: [], customAsrConfigured: false, defaultCustomModel: 'whisper-1' },
    }))
    const wire = new BoardClient({ call: rpcCall } as never)
    const onSend = vi.fn(async () => true)
    const onStop = vi.fn(async () => true)

    render(
      <AgentChatDock
        sessionId="sess-1"
        running
        legacy={{
          nodes: [
            {
              kind: 'user',
              seq: 1,
              time: 1000,
              content: [{ type: 'text', text: '[架构视图上下文: .arch/context.mmd]\n帮我看看这里' }],
              source: null,
            },
            {
              kind: 'assistant',
              seq: 2,
              time: 1001,
              turn: 1,
              step: 1,
              blocks: [{ kind: 'text', text: '我来检查一下依赖边界。' }],
            },
          ],
          partial: {
            turn: 2,
            step: 1,
            blocks: [{ kind: 'text', text: '正在修改 context.mmd…' }],
          },
          runningCalls: [
            {
              callId: 'c1',
              name: 'edit_file',
              turn: 2,
              step: 1,
              time: 1002,
              phase: 'start',
              argsRaw: '{}',
              args: {} as never,
              subCalls: [],
            },
          ],
        }}
        focus={{
          diagramPath: 'arch-model/context.mmd',
          selectedTargets: ['ViewStream'],
          activeProposalId: null,
        }}
        wire={wire}
        onSendMessage={onSend}
        onStopSession={onStop}
        onClose={vi.fn()}
        t={t}
      />,
    )

    expect(screen.getByText('帮我看看这里')).toBeTruthy()
    expect(screen.getByText('我来检查一下依赖边界。')).toBeTruthy()
    expect(screen.getByText('正在修改 context.mmd…')).toBeTruthy()
    expect(screen.getByText('edit_file')).toBeTruthy()

    const textarea = screen.getByTestId ? document.querySelector('[data-arch-chat-input]') as HTMLTextAreaElement : null
    expect(textarea).not.toBeNull()
    fireEvent.change(textarea!, { target: { value: '顺便删掉多余依赖' } })
    fireEvent.click(document.querySelector('[data-arch-chat-send-btn]')!)

    await waitFor(() => {
      expect(onSend).toHaveBeenCalledWith(
        '[架构视图上下文: .arch/arch-model/context.mmd | 选中节点: ViewStream]\n顺便删掉多余依赖',
      )
    })

    fireEvent.click(document.querySelector('[data-arch-chat-stop-btn]')!)
    await waitFor(() => {
      expect(onStop).toHaveBeenCalledTimes(1)
    })
  })
})

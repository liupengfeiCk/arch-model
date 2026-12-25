// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  admitImageFiles,
  ChatImageLoader,
  classifyPendingInteraction,
  collectAssistantImages,
  collectContentImages,
  collectPendingEchoes,
  nodeCarriesRequestId,
  probeConversationController,
  revealMainChat,
  sendPreparedImages,
  type ChatImageAttachmentRef,
  type ImageLimitsLike,
} from '../src/ui/chat-host.ts'
import { AgentChatDock, ChatImageGroup, type AgentChatImageHost } from '../src/ui/AgentChatDock.tsx'
import { zh, type ArchModelLocaleKey } from '../src/ui/locales.ts'

const t = (key: ArchModelLocaleKey): string => zh[key]

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function imageFile(name = 'a.png', type = 'image/png', size = 10): File {
  const file = new File(['x'.repeat(size)], name, { type })
  if (!('size' in file) || file.size !== size) Object.defineProperty(file, 'size', { value: size })
  return file
}

const limits: ImageLimitsLike = {
  mediaTypes: ['image/png', 'image/jpeg'],
  maxImagesPerMessage: 2,
  maxImageBytes: 100,
  maxMessageImageBytes: 150,
}

describe('image admission', () => {
  it('rejects non-images and directories before createDrafts', () => {
    expect(admitImageFiles([new File(['a'], 'a.txt', { type: 'text/plain' })], { limits }))
      .toMatchObject({ ok: false, error: 'image.nonImage' })
    const dir = imageFile('folder')
    expect(admitImageFiles([dir], { limits, directories: new Set([dir]) }))
      .toMatchObject({ ok: false, error: 'image.directory' })
  })

  it('enforces count, per-file and total limits', () => {
    expect(admitImageFiles([imageFile('a'), imageFile('b'), imageFile('c')], { limits }))
      .toMatchObject({ ok: false, error: 'image.tooMany' })
    expect(admitImageFiles([imageFile('big', 'image/png', 101)], { limits }))
      .toMatchObject({ ok: false, error: 'image.fileTooLarge' })
    expect(admitImageFiles([imageFile('a', 'image/png', 80), imageFile('b', 'image/png', 80)], { limits }))
      .toMatchObject({ ok: false, error: 'image.totalTooLarge' })
    expect(admitImageFiles([imageFile('a'), imageFile('b')], { limits }).ok).toBe(true)
  })

  it('falls through when limits are undefined (host remains the authority)', () => {
    expect(admitImageFiles([imageFile('a'), imageFile('b'), imageFile('c')]).ok).toBe(true)
  })
})

describe('conversation capability probe', () => {
  it('returns null when image methods are missing', () => {
    expect(probeConversationController({ createDrafts: vi.fn() })).toBeNull()
    expect(probeConversationController(undefined)).toBeNull()
  })

  it('probes all required methods and reads input phase', () => {
    const state = { phase: 'plain' }
    const blockState = { value: undefined as unknown }
    const controller = {
      createDrafts: vi.fn(),
      sendSession: vi.fn(),
      releaseDraftAttachment: vi.fn(),
      releaseDraftAttachments: vi.fn(),
      fileUploads: { getSnapshot: () => ({}), subscribe: () => () => {} },
      input: { for: () => ({ state: { getSnapshot: () => state } }) },
      blocks: {
        storeFor: () => ({ getSnapshot: () => blockState.value }),
      },
    }
    const capability = probeConversationController(controller)
    expect(capability).not.toBeNull()
    expect(probeConversationController(controller)).toBe(capability)
    state.phase = 'submitting'
    expect(capability!.readInputPhase({ ctx: {} } as never)).toBe('submitting')
    expect(capability!.readComposerBlock({ sessionId: 's1', ctx: {} } as never)).toBe(false)
    blockState.value = { reason: 'choose model' }
    expect(capability!.readComposerBlock({ sessionId: 's1', ctx: {} } as never)).toBe(true)
  })
})

describe('image send lifecycle (production sendPreparedImages path)', () => {
  it('waits for upload-backed drafts to become ready before sendSession', async () => {
    let snapshot: Record<string, unknown> = { 'draft-1': { status: 'uploading', loaded: 1 } }
    const listeners = new Set<() => void>()
    const sendSession = vi.fn(async () => ({ kind: 'success' }))
    const releaseDraftAttachment = vi.fn()
    const capability = probeConversationController({
      createDrafts: vi.fn(),
      sendSession,
      releaseDraftAttachment,
      releaseDraftAttachments: vi.fn(),
      fileUploads: {
        getSnapshot: () => snapshot,
        subscribe: (listener: () => void) => {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
      },
      input: { for: () => ({ state: { getSnapshot: () => ({ phase: 'plain' }) } }) },
    })!
    const pending = sendPreparedImages({
      capability,
      binding: { session: {} } as never,
      attachmentIds: ['draft-1'] as never,
      text: '',
      uploadImages: true,
    })
    expect(sendSession).not.toHaveBeenCalled()
    snapshot = { 'draft-1': { status: 'ready', receiptId: 'r1' } }
    for (const listener of listeners) listener()
    await expect(pending).resolves.toMatchObject({ ok: true })
    expect(sendSession).toHaveBeenCalledTimes(1)
    expect(releaseDraftAttachment).not.toHaveBeenCalled()
  })

  it('releases upload-failed drafts and never sends them', async () => {
    const sendSession = vi.fn(async () => ({ kind: 'success' }))
    const releaseDraftAttachment = vi.fn()
    const capability = probeConversationController({
      createDrafts: vi.fn(),
      sendSession,
      releaseDraftAttachment,
      releaseDraftAttachments: vi.fn(),
      fileUploads: {
        getSnapshot: () => ({ 'draft-1': { status: 'error', message: 'host refused' } }),
        subscribe: () => () => {},
      },
      input: { for: () => ({ state: { getSnapshot: () => ({ phase: 'plain' }) } }) },
    })!
    const result = await sendPreparedImages({
      capability,
      binding: { session: {} } as never,
      attachmentIds: ['draft-1'] as never,
      text: 'keep',
      uploadImages: true,
    })
    expect(result).toMatchObject({ ok: false, stage: 'upload', keptText: true })
    expect(releaseDraftAttachment).toHaveBeenCalledWith('draft-1')
    expect(sendSession).not.toHaveBeenCalled()
  })

  it('releases every prepared id on send error and keeps text', async () => {
    const releaseDraftAttachment = vi.fn()
    const capability = probeConversationController({
      createDrafts: vi.fn(),
      sendSession: vi.fn(async () => ({ kind: 'error' })),
      releaseDraftAttachment,
      releaseDraftAttachments: vi.fn(),
      fileUploads: { getSnapshot: () => ({}), subscribe: () => () => {} },
      input: { for: () => ({ state: { getSnapshot: () => ({ phase: 'plain' }) } }) },
    })!
    const result = await sendPreparedImages({
      capability,
      binding: { session: {} } as never,
      attachmentIds: ['draft-1', 'draft-2'] as never,
      text: 'keep me',
      uploadImages: true,
    })
    expect(result).toMatchObject({ ok: false, stage: 'send', keptText: true })
    expect(releaseDraftAttachment).toHaveBeenCalledWith('draft-1')
    expect(releaseDraftAttachment).toHaveBeenCalledWith('draft-2')
  })

  it('keeps ownership with the host echo once accepted, even if outcome reports error', async () => {
    const releaseDraftAttachment = vi.fn()
    const capability = probeConversationController({
      createDrafts: vi.fn(),
      sendSession: vi.fn(async (
        _session: unknown, _text: string, _ids: readonly string[], _mode: string,
        _signal?: AbortSignal, accept?: () => void,
      ) => {
        accept?.()
        return { kind: 'error' }
      }),
      releaseDraftAttachment,
      releaseDraftAttachments: vi.fn(),
      fileUploads: { getSnapshot: () => ({}), subscribe: () => () => {} },
      input: { for: () => ({ state: { getSnapshot: () => ({ phase: 'plain' }) } }) },
    })!
    const result = await sendPreparedImages({
      capability,
      binding: { session: {} } as never,
      attachmentIds: ['draft-1'] as never,
      text: '',
      uploadImages: true,
    })
    expect(result).toMatchObject({ ok: true })
    expect(releaseDraftAttachment).not.toHaveBeenCalled()
  })
})

describe('thin durable image loader', () => {
  const ref = (id: string): ChatImageAttachmentRef => ({
    attachmentId: id,
    mediaType: 'image/png',
    bytes: 1,
    width: 1,
    height: 1,
  })

  it('dedupes in-flight reads and revokes only its own urls on dispose', async () => {
    let resolveRead!: (value: unknown) => void
    const readAttachment = vi.fn(() => new Promise<unknown>((resolve) => { resolveRead = resolve }))
    const createObjectURL = vi.fn(() => 'blob:own-1')
    const revokeObjectURL = vi.fn()
    const loader = new ChatImageLoader({ readAttachment: readAttachment as never, createObjectURL, revokeObjectURL })
    const first = loader.load(ref('att-1'))
    const second = loader.load(ref('att-1'))
    expect(readAttachment).toHaveBeenCalledTimes(1)
    expect(first).toBe(second)
    resolveRead({ ok: true, value: { attachment: ref('att-1'), data: new Uint8Array([1]) } })
    await expect(first).resolves.toBe('blob:own-1')
    expect(loader.peek(ref('att-1'))).toBe('blob:own-1')
    loader.dispose()
    loader.dispose()
    expect(revokeObjectURL).toHaveBeenCalledTimes(1)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:own-1')
  })

  it('discards a late read that resolves after dispose without creating a url', async () => {
    let resolveRead!: (value: unknown) => void
    const readAttachment = vi.fn(() => new Promise<unknown>((resolve) => { resolveRead = resolve }))
    const createObjectURL = vi.fn(() => 'blob:late')
    const revokeObjectURL = vi.fn()
    const loader = new ChatImageLoader({ readAttachment: readAttachment as never, createObjectURL, revokeObjectURL })
    const pending = loader.load(ref('att-2'))
    loader.dispose()
    resolveRead({ ok: true, value: { attachment: ref('att-2'), data: new Uint8Array([1]) } })
    await expect(pending).rejects.toThrow('disposed')
    expect(createObjectURL).not.toHaveBeenCalled()
    expect(revokeObjectURL).not.toHaveBeenCalled()
  })

  it('never touches host preview urls', () => {
    const revokeObjectURL = vi.fn()
    const loader = new ChatImageLoader({
      readAttachment: vi.fn() as never,
      createObjectURL: vi.fn(),
      revokeObjectURL,
    })
    const echoes = collectPendingEchoes([{
      requestId: 'r1',
      placement: 'transcript',
      text: '',
      attachments: [{ type: 'image', value: { previewUrl: 'blob:host-preview', name: 'p.png' } }],
    }])
    expect(echoes[0]!.images[0]).toMatchObject({ preview: { url: 'blob:host-preview' } })
    loader.dispose()
    expect(revokeObjectURL).not.toHaveBeenCalled()
  })
})

describe('image source collection', () => {
  const attachment = { attachmentId: 'att-1', mediaType: 'image/png', bytes: 2, width: 1, height: 1, name: 'pic.png' }

  it('collects user and assistant images and ignores non-image blocks', () => {
    expect(collectContentImages([
      { type: 'text', text: 'hi' },
      { type: 'image', attachment },
      { type: 'tool-result', attachment },
    ])).toEqual([{ attachment, label: 'pic.png' }])
    expect(collectAssistantImages([
      { kind: 'text', text: 'hi' },
      { kind: 'image', attachment },
      { kind: 'tool-call', id: 'x' } as never,
    ])).toEqual([{ attachment, label: 'pic.png' }])
  })

  it('dedupes transcript echoes by rpcId and classifies interaction kinds', () => {
    const node = { kind: 'user', source: { kind: 'user', rpcId: 'r1' } }
    expect(nodeCarriesRequestId(node as never, 'r1')).toBe(true)
    expect(nodeCarriesRequestId(node as never, 'other')).toBe(false)
    expect(collectPendingEchoes([
      { requestId: 'r1', placement: 'transcript', text: 'a', attachments: [] },
      { requestId: 'r2', placement: 'queued', text: 'b', attachments: [] },
    ]).map(echo => echo.requestId)).toEqual(['r1'])
    expect(classifyPendingInteraction('approval')).toBe('approval')
    expect(classifyPendingInteraction('question')).toBe('question')
    expect(classifyPendingInteraction('plan-review')).toBe('unknown')
  })
})

describe('reveal main chat', () => {
  function seat(containsActive: boolean): Element {
    const seatElement = document.createElement('div')
    const input = document.createElement('input')
    seatElement.appendChild(input)
    seatElement.scrollIntoView = vi.fn()
    const active = containsActive ? input : document.createElement('button')
    return Object.assign(seatElement, { __active: active }) as never
  }

  const basePorts = (overrides: Record<string, unknown> = {}) => {
    const seatElement = seat(true)
    const focusInput = vi.fn()
    const openSession = vi.fn()
    const hide = vi.fn()
    return {
      sessionId: 's1',
      getBinding: vi.fn(() => ({ ctx: { id: 'ctx-1' } })),
      openSession,
      tabsIn: vi.fn(() => [{ id: 'tab-1', kind: 'arch-model' }]),
      hide,
      archModelKind: 'arch-model',
      waitForLayout: vi.fn(async () => seatElement),
      focusInput,
      activeElement: () => (seatElement as unknown as { __active: Element }).__active,
      ...overrides,
    }
  }

  it('hides the arch tab, scrolls, focuses with the re-resolved binding ctx and verifies activeElement', async () => {
    let calls = 0
    const ports = basePorts({
      getBinding: vi.fn(() => {
        calls += 1
        return { ctx: { id: calls === 1 ? 'ctx-before' : 'ctx-after' } }
      }),
    })
    const result = await revealMainChat(ports as never)
    expect(result).toEqual({ ok: true })
    expect(ports.openSession).toHaveBeenCalledWith('s1')
    expect(ports.hide).toHaveBeenCalledWith('tab-1')
    expect(ports.focusInput).toHaveBeenCalledWith({ id: 'ctx-after' })
  })

  it('fails and keeps card when focus does not land inside the seat', async () => {
    const badSeat = seat(false)
    const ports = basePorts({
      waitForLayout: vi.fn(async () => badSeat),
      activeElement: () => (badSeat as unknown as { __active: Element }).__active,
    })
    const result = await revealMainChat(ports as never)
    expect(result.ok).toBe(false)
    expect(result.error).toContain('focus')
  })

  it('collapses expanded dock only when the arch tab is absent', async () => {
    const toggleExpanded = vi.fn()
    const exitFullscreen = vi.fn()
    const ports = basePorts({
      tabsIn: vi.fn(() => []),
      isExpanded: () => true,
      toggleExpanded,
      isFullscreen: () => true,
      exitFullscreen,
    })
    await revealMainChat(ports as never)
    expect(exitFullscreen).toHaveBeenCalledTimes(1)
    expect(toggleExpanded).toHaveBeenCalledTimes(1)
  })
})

describe('AgentChatDock image/pending/feedback UI', () => {
  function renderDock(extra: Partial<Parameters<typeof AgentChatDock>[0]> = {}) {
    const onRevealMainChat = vi.fn(async () => ({ ok: false, error: 'not found' }))
    const openFeedback = vi.fn(async () => false)
    const rendered = render(
      <AgentChatDock
        sessionId="s1"
        running={false}
        legacy={{ nodes: [], partial: null, runningCalls: [] }}
        focus={{ diagramPath: null, selectedTargets: [], activeProposalId: null, diagramMermaid: null }}
        wire={{ getVoiceStatus: vi.fn(async () => ({ ok: false, error: { code: 'unavailable', message: 'no voice' } })) } as never}
        onSendMessage={vi.fn(async () => true)}
        onClose={vi.fn()}
        t={t}
        pendingInteraction={{ key: 'p1', kind: 'approval' }}
        onRevealMainChat={onRevealMainChat}
        feedback={{ available: true, open: openFeedback }}
        {...extra}
      />,
    )
    return { ...rendered, onRevealMainChat, openFeedback }
  }

  function imageHostFor(
    createDrafts: ReturnType<typeof vi.fn>,
    sendSession: ReturnType<typeof vi.fn>,
    fileUploads: { getSnapshot: () => Record<string, unknown>; subscribe: (listener: () => void) => () => void },
    releaseDraftAttachment: ReturnType<typeof vi.fn> = vi.fn(),
  ): AgentChatImageHost {
    return {
      capability: probeConversationController({
        createDrafts,
        sendSession,
        releaseDraftAttachment,
        releaseDraftAttachments: vi.fn(),
        fileUploads,
        input: { for: () => ({ state: { getSnapshot: () => ({ phase: 'plain' }) } }) },
      })!,
      binding: { session: {} } as never,
      sessionId: 's1',
      uploadImages: true,
      eligible: true,
      permission: true,
      busy: false,
      loader: null,
    }
  }

  it('hides image entry and shows hint when capability is missing', () => {
    const host: AgentChatImageHost = {
      capability: null,
      binding: undefined,
      sessionId: 's1',
      uploadImages: true,
      eligible: true,
      permission: true,
      busy: false,
      loader: null,
    }
    renderDock({ imageHost: host })
    expect(screen.queryByLabelText('添加图片')).toBeNull()
    expect(screen.getByText(zh['chat.image.hostUnavailable'])).toBeTruthy()
  })

  it('toggles collapsed pending card, keeps it after reveal failure, and has no close button', async () => {
    const { onRevealMainChat } = renderDock()
    expect(screen.getByText(zh['chat.pending.approval'])).toBeTruthy()
    fireEvent.click(screen.getByText(zh['chat.pending.collapse']))
    expect(screen.queryByText(zh['chat.pending.approval'])).toBeTruthy()
    expect(screen.queryByText(zh['chat.pending.reveal'])).toBeNull()
    fireEvent.click(screen.getByText(zh['chat.pending.expand']))
    fireEvent.click(screen.getByText(zh['chat.pending.reveal']))
    await waitFor(() => expect(onRevealMainChat).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByText(zh['chat.pending.revealFailed'])).toBeTruthy())
    expect(screen.getByText(zh['chat.pending.approval'])).toBeTruthy()
  })

  it('shows question text and options, keeps them through collapse/expand, and can reveal main chat', async () => {
    const { onRevealMainChat } = renderDock({
      pendingInteraction: {
        key: 'q1',
        kind: 'question',
        questions: [{
          id: 'q1',
          question: '选择部署环境？',
          options: [{ label: '预发' }, { label: '生产' }],
        }],
      },
    })
    expect(screen.getByText('选择部署环境？')).toBeTruthy()
    expect(screen.getByText('预发')).toBeTruthy()
    expect(screen.getByText('生产')).toBeTruthy()
    expect(screen.getByText(zh['chat.pending.reveal'])).toBeTruthy()
    fireEvent.click(screen.getByText(zh['chat.pending.collapse']))
    expect(screen.queryByText('选择部署环境？')).toBeNull()
    expect(screen.queryByText('预发')).toBeNull()
    fireEvent.click(screen.getByText(zh['chat.pending.expand']))
    expect(screen.getByText('选择部署环境？')).toBeTruthy()
    expect(screen.getByText('预发')).toBeTruthy()
    fireEvent.click(screen.getByText(zh['chat.pending.reveal']))
    await waitFor(() => expect(onRevealMainChat).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('button', { name: /关闭/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /回答/ })).toBeNull()
  })

  it('shows the approval action and reason summary', () => {
    renderDock({
      pendingInteraction: {
        key: 'a1',
        kind: 'approval',
        toolName: 'run_command',
        reason: 'pnpm test',
      },
    })
    expect(screen.getByText('run_command')).toBeTruthy()
    expect(screen.getByText('pnpm test')).toBeTruthy()
    expect(screen.getByText(zh['chat.pending.approval'])).toBeTruthy()
  })

  it('shows an explicit placeholder for an unknown pending interaction', () => {
    renderDock({ pendingInteraction: { key: 'u1', kind: 'unknown' } })
    expect(screen.getByText(zh['chat.pending.unknown'])).toBeTruthy()
    expect(screen.getByText(zh['chat.pending.unknownDetail'])).toBeTruthy()
  })

  it('submits a question option, ignores duplicate clicks while submitting, and clears the card', async () => {
    let resolveAnswer!: () => void
    const onSubmitQuestionAnswer = vi.fn((_key: string, _answers: readonly { id: string; selected: readonly string[] }[]) => new Promise<void>((resolve) => {
      resolveAnswer = resolve
    }))
    const { container } = renderDock({
      pendingInteraction: {
        key: 'q1',
        kind: 'question',
        questions: [{
          id: 'q1',
          question: '选择部署环境？',
          options: [{ label: '预发' }, { label: '生产' }],
        }],
      },
      onSubmitQuestionAnswer,
    })
    const card = container.querySelector('[data-arch-pending-card]')!
    fireEvent.click(screen.getByText('预发'))
    await waitFor(() => expect(onSubmitQuestionAnswer).toHaveBeenCalledTimes(1))
    expect(onSubmitQuestionAnswer.mock.calls[0]).toEqual(['q1', [{ id: 'q1', selected: ['预发'] }]])
    expect((screen.getByText('预发') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByText('生产'))
    expect(onSubmitQuestionAnswer).toHaveBeenCalledTimes(1)
    expect(screen.getByText(zh['chat.pending.submitting'])).toBeTruthy()
    expect(card.querySelector('textarea')).toBeNull()
    expect(card.querySelector('input')).toBeNull()
    expect(screen.queryByRole('button', { name: /关闭/ })).toBeNull()
    resolveAnswer()
    await waitFor(() => expect(container.querySelector('[data-arch-pending-card]')).toBeNull())
  })

  it('keeps a failed question submission, retries it, and still allows reveal fallback', async () => {
    const onRevealMainChat = vi.fn(async () => ({ ok: true }))
    const onSubmitQuestionAnswer = vi.fn()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(undefined)
    renderDock({
      pendingInteraction: {
        key: 'q1',
        kind: 'question',
        questions: [{
          id: 'q1',
          question: '选择部署环境？',
          options: [{ label: '预发' }],
        }],
      },
      onSubmitQuestionAnswer,
      onRevealMainChat,
    })
    fireEvent.click(screen.getByText('预发'))
    await waitFor(() => expect(screen.getByText(zh['chat.pending.submitFailed'])).toBeTruthy())
    expect(screen.getByText('选择部署环境？')).toBeTruthy()
    fireEvent.click(screen.getByText(zh['chat.pending.reveal']))
    await waitFor(() => expect(onRevealMainChat).toHaveBeenCalledTimes(1))
    expect(screen.getByText(zh['chat.pending.retry'])).toBeTruthy()
    fireEvent.click(screen.getByText(zh['chat.pending.retry']))
    await waitFor(() => expect(onSubmitQuestionAnswer).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByText('选择部署环境？')).toBeNull())
  })

  it('toggles multiple question selections and submits one selected array', async () => {
    let resolveAnswer!: () => void
    const onSubmitQuestionAnswer = vi.fn((_key: string, _answers: readonly { id: string; selected: readonly string[] }[]) => new Promise<void>((resolve) => {
      resolveAnswer = resolve
    }))
    renderDock({
      pendingInteraction: {
        key: 'q1',
        kind: 'question',
        questions: [{
          id: 'q1',
          question: '选择环境？',
          multiSelect: true,
          options: [{ label: '预发' }, { label: '生产' }],
        }],
      },
      onSubmitQuestionAnswer,
    })
    const submit = screen.getByRole('button', { name: zh['chat.pending.submitAnswer'] }) as HTMLButtonElement
    expect(submit.disabled).toBe(true)
    expect(screen.getByText(zh['chat.pending.selectOptions'])).toBeTruthy()
    fireEvent.click(screen.getByText('预发'))
    fireEvent.click(screen.getByText('生产'))
    expect(submit.disabled).toBe(false)
    fireEvent.click(screen.getByText('预发'))
    expect((screen.getByText('预发') as HTMLButtonElement).getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(screen.getByText('生产'))
    expect(submit.disabled).toBe(true)
    fireEvent.click(screen.getByText('预发'))
    fireEvent.click(screen.getByText('生产'))
    fireEvent.click(submit)
    await waitFor(() => expect(onSubmitQuestionAnswer).toHaveBeenCalledTimes(1))
    expect(onSubmitQuestionAnswer.mock.calls[0]).toEqual(['q1', [{ id: 'q1', selected: ['预发', '生产'] }]])
    expect((screen.getByRole('button', { name: zh['chat.pending.submitAnswer'] }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: zh['chat.pending.submitAnswer'] }))
    expect(onSubmitQuestionAnswer).toHaveBeenCalledTimes(1)
    resolveAnswer()
    await waitFor(() => expect(screen.queryByText('选择环境？')).toBeNull())
  })

  it('submits an approval decision and clears the card on success', async () => {
    const onSubmitApprovalDecision = vi.fn(async () => {})
    renderDock({
      pendingInteraction: {
        key: 'a1',
        kind: 'approval',
        toolName: 'run_command',
        reason: 'pnpm test',
      },
      onSubmitApprovalDecision,
    })
    fireEvent.click(screen.getByText(zh['chat.pending.approve']))
    await waitFor(() => expect(onSubmitApprovalDecision).toHaveBeenCalledWith('a1', 'allowed-once'))
    await waitFor(() => expect(screen.queryByText('run_command')).toBeNull())
  })

  it('submits an approval rejection decision', async () => {
    const onSubmitApprovalDecision = vi.fn(async () => {})
    renderDock({
      pendingInteraction: {
        key: 'a1',
        kind: 'approval',
        toolName: 'run_command',
        reason: 'pnpm test',
      },
      onSubmitApprovalDecision,
    })
    fireEvent.click(screen.getByText(zh['chat.pending.reject']))
    await waitFor(() => expect(onSubmitApprovalDecision).toHaveBeenCalledWith('a1', 'rejected'))
    await waitFor(() => expect(screen.queryByText('run_command')).toBeNull())
  })

  it('keeps a failed approval submission and retries it', async () => {
    const onSubmitApprovalDecision = vi.fn()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(undefined)
    renderDock({
      pendingInteraction: {
        key: 'a1',
        kind: 'approval',
        toolName: 'run_command',
        reason: 'pnpm test',
      },
      onSubmitApprovalDecision,
    })
    fireEvent.click(screen.getByText(zh['chat.pending.approve']))
    await waitFor(() => expect(screen.getByText(zh['chat.pending.submitFailed'])).toBeTruthy())
    expect(screen.getByText('run_command')).toBeTruthy()
    fireEvent.click(screen.getByText(zh['chat.pending.retry']))
    await waitFor(() => expect(onSubmitApprovalDecision).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByText('run_command')).toBeNull())
  })

  it('shows feedback error and keeps session when feedback open fails', async () => {
    const { openFeedback } = renderDock()
    fireEvent.click(screen.getByText(zh['chat.feedback']))
    await waitFor(() => expect(openFeedback).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByText(zh['chat.feedbackFailed'])).toBeTruthy())
    expect(screen.getByLabelText(zh['chat.title'])).toBeTruthy()
  })

  it('renders a pure-image transcript echo without needing text and allows sending with empty text', async () => {
    const host: AgentChatImageHost = {
      capability: probeConversationController({
        createDrafts: vi.fn(() => [{ id: 'd1', kind: 'image' }]),
        sendSession: vi.fn(async () => ({ kind: 'success' })),
        releaseDraftAttachment: vi.fn(),
        releaseDraftAttachments: vi.fn(),
        fileUploads: { getSnapshot: () => ({}), subscribe: () => () => {} },
        input: { for: () => ({ state: { getSnapshot: () => ({ phase: 'plain' }) } }) },
      })!,
      binding: { session: {} } as never,
      sessionId: 's1',
      uploadImages: true,
      eligible: true,
      permission: true,
      busy: false,
      loader: null,
      renderImages: ({ images }) => <img alt="rendered-by-factory" src={(images[0] as never as { preview: { url: string } }).preview.url} />,
    }
    renderDock({
      imageHost: host,
      pendingSubmissions: [{
        requestId: 'r1',
        placement: 'transcript',
        text: '',
        attachments: [{ type: 'image', value: { previewUrl: 'blob:host-preview', name: 'p.png' } }],
      }],
    })
    expect(screen.getByAltText('rendered-by-factory').getAttribute('src')).toBe('blob:host-preview')
    expect(screen.getByLabelText('添加图片')).toBeTruthy()
    const sendButton = screen.getByLabelText(zh['chat.send']) as HTMLButtonElement
    expect(sendButton.disabled).toBe(true)
  })

  it('creates image drafts immediately on selection, shows upload state and releases on remove', async () => {
    const createDrafts = vi.fn(() => [{
      id: 'd1',
      kind: 'image',
      file: imageFile('p.png'),
      previewUrl: 'blob:host-draft',
    }])
    const releaseDraftAttachment = vi.fn()
    const capability = probeConversationController({
      createDrafts,
      sendSession: vi.fn(async () => ({ kind: 'success' })),
      releaseDraftAttachment,
      releaseDraftAttachments: vi.fn(),
      fileUploads: {
        getSnapshot: () => ({ d1: { status: 'uploading' } }),
        subscribe: () => () => {},
      },
      input: { for: () => ({ state: { getSnapshot: () => ({ phase: 'plain' }) } }) },
    })!
    const host: AgentChatImageHost = {
      capability,
      binding: { session: {} } as never,
      sessionId: 's1',
      uploadImages: true,
      eligible: true,
      permission: true,
      busy: false,
      loader: null,
    }
    const { container } = renderDock({ imageHost: host })
    const input = container.querySelector('[data-arch-image-input]') as HTMLInputElement
    expect(input).toBeTruthy()
    fireEvent.change(input, { target: { files: [imageFile('p.png')] } })
    expect(createDrafts).toHaveBeenCalledTimes(1)
    expect(createDrafts.mock.calls[0]![2]).toBe(true)
    await waitFor(() => expect(screen.getByText('p.png')).toBeTruthy())
    await waitFor(() => expect(screen.getByText(zh['chat.image.uploading'])).toBeTruthy())
    fireEvent.click(screen.getByLabelText(`${zh['chat.image.remove']} p.png`))
    expect(releaseDraftAttachment).toHaveBeenCalledWith('d1')
    await waitFor(() => expect(screen.queryByText('p.png')).toBeNull())
  })

  it('does not show upload state for a continuation session', async () => {
    const createDrafts = vi.fn(() => [{
      id: 'd1',
      kind: 'image',
      file: imageFile('p.png'),
      previewUrl: 'blob:host-draft',
    }])
    const capability = probeConversationController({
      createDrafts,
      sendSession: vi.fn(async () => ({ kind: 'success' })),
      releaseDraftAttachment: vi.fn(),
      releaseDraftAttachments: vi.fn(),
      fileUploads: { getSnapshot: () => ({ d1: { status: 'uploading' } }), subscribe: () => () => {} },
      input: { for: () => ({ state: { getSnapshot: () => ({ phase: 'plain' }) } }) },
    })!
    const host: AgentChatImageHost = {
      capability,
      binding: { session: {} } as never,
      sessionId: 's1',
      uploadImages: false,
      eligible: true,
      permission: true,
      busy: false,
      loader: null,
    }
    const { container } = renderDock({ imageHost: host })
    fireEvent.change(container.querySelector('[data-arch-image-input]') as HTMLInputElement, {
      target: { files: [imageFile('p.png')] },
    })
    expect(createDrafts.mock.calls[0]![2]).toBe(false)
    await waitFor(() => expect(screen.getByText('p.png')).toBeTruthy())
    expect(container.querySelector('[data-arch-upload-tray]')).toBeNull()
  })

  it('rejects image paste while a session gate is busy without creating drafts', async () => {
    const createDrafts = vi.fn()
    const capability = probeConversationController({
      createDrafts,
      sendSession: vi.fn(async () => ({ kind: 'success' })),
      releaseDraftAttachment: vi.fn(),
      releaseDraftAttachments: vi.fn(),
      fileUploads: { getSnapshot: () => ({}), subscribe: () => () => {} },
      input: { for: () => ({ state: { getSnapshot: () => ({ phase: 'submitting' }) } }) },
    })!
    const host: AgentChatImageHost = {
      capability,
      binding: { session: {} } as never,
      sessionId: 's1',
      uploadImages: true,
      eligible: true,
      permission: true,
      busy: true,
      loader: null,
    }
    const { container } = renderDock({ imageHost: host })
    expect(container.querySelector('[data-arch-image-add-btn]')).toBeNull()
    fireEvent.paste(container.querySelector('[data-arch-chat-dock]')!, {
      clipboardData: { files: [imageFile('p.png')] },
    })
    await waitFor(() => expect(screen.getByText(zh['chat.image.notAvailable'])).toBeTruthy())
    expect(createDrafts).not.toHaveBeenCalled()
  })

  it('pastes screenshot files into a draft, uploads, and sends through the production path', async () => {
    let snapshot: Record<string, unknown> = { d1: { status: 'uploading' } }
    const listeners = new Set<() => void>()
    const createDrafts = vi.fn(() => [{
      id: 'd1',
      kind: 'image',
      file: imageFile('paste.png'),
      previewUrl: 'blob:paste',
    }])
    const sendSession = vi.fn(async () => ({ kind: 'success' }))
    const host = imageHostFor(createDrafts, sendSession, {
      getSnapshot: () => snapshot,
      subscribe: (listener) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    })
    const { container } = renderDock({ imageHost: host })
    const prevented = fireEvent.paste(container.querySelector('[data-arch-chat-dock]')!, {
      clipboardData: { files: [imageFile('paste.png')], items: [] },
    })
    expect(prevented).toBe(false)
    expect(createDrafts).toHaveBeenCalledTimes(1)
    expect(createDrafts.mock.calls[0]![1]).toHaveLength(1)
    await waitFor(() => expect(screen.getByText('paste.png')).toBeTruthy())
    expect(screen.getByText(zh['chat.image.uploading'])).toBeTruthy()
    snapshot = { d1: { status: 'ready', receiptId: 'r1' } }
    for (const listener of listeners) listener()
    await waitFor(() => expect(screen.getByText(zh['chat.image.uploadReady'])).toBeTruthy())
    fireEvent.click(screen.getByLabelText(zh['chat.send']))
    await waitFor(() => expect(sendSession).toHaveBeenCalledTimes(1))
    expect(sendSession).toHaveBeenCalledWith({}, '', ['d1'], 'queue', undefined, expect.any(Function))
    await waitFor(() => expect(screen.queryByText('paste.png')).toBeNull())
  })

  it('pastes an image from clipboard items when files are empty', async () => {
    const createDrafts = vi.fn(() => [{
      id: 'd1',
      kind: 'image',
      file: imageFile('item.png'),
      previewUrl: 'blob:item',
    }])
    const host = imageHostFor(createDrafts, vi.fn(async () => ({ kind: 'success' })), {
      getSnapshot: () => ({}),
      subscribe: () => () => {},
    })
    const { container } = renderDock({ imageHost: host })
    const prevented = fireEvent.paste(container.querySelector('[data-arch-chat-dock]')!, {
      clipboardData: {
        files: [],
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => imageFile('item.png') }],
      },
    })
    expect(prevented).toBe(false)
    expect(createDrafts).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.getByText('item.png')).toBeTruthy())
  })

  it('falls back to clipboard items when files contain only non-image files', async () => {
    const createDrafts = vi.fn(() => [{
      id: 'd1',
      kind: 'image',
      file: imageFile('fallback.png'),
      previewUrl: 'blob:fallback',
    }])
    const host = imageHostFor(createDrafts, vi.fn(async () => ({ kind: 'success' })), {
      getSnapshot: () => ({}),
      subscribe: () => () => {},
    })
    const { container } = renderDock({ imageHost: host })
    const prevented = fireEvent.paste(container.querySelector('[data-arch-chat-dock]')!, {
      clipboardData: {
        files: [new File(['text'], 'note.txt', { type: 'text/plain' })],
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => imageFile('fallback.png') }],
      },
    })
    expect(prevented).toBe(false)
    expect(createDrafts).toHaveBeenCalledTimes(1)
    expect(createDrafts.mock.calls[0]![1][0].name).toBe('fallback.png')
    await waitFor(() => expect(screen.getByText('fallback.png')).toBeTruthy())
  })

  it('prefers image files over image clipboard items when both are present', async () => {
    const createDrafts = vi.fn(() => [{
      id: 'd1',
      kind: 'image',
      file: imageFile('from-files.png'),
      previewUrl: 'blob:from-files',
    }])
    const host = imageHostFor(createDrafts, vi.fn(async () => ({ kind: 'success' })), {
      getSnapshot: () => ({}),
      subscribe: () => () => {},
    })
    const { container } = renderDock({ imageHost: host })
    const prevented = fireEvent.paste(container.querySelector('[data-arch-chat-dock]')!, {
      clipboardData: {
        files: [imageFile('from-files.png')],
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => imageFile('from-items.png') }],
      },
    })
    expect(prevented).toBe(false)
    expect(createDrafts).toHaveBeenCalledTimes(1)
    expect(createDrafts.mock.calls[0]![1][0].name).toBe('from-files.png')
    await waitFor(() => expect(screen.getByText('from-files.png')).toBeTruthy())
  })

  it('opens the file picker from the add-image button and uses the same intake path', async () => {
    const createDrafts = vi.fn(() => [{
      id: 'd1',
      kind: 'image',
      file: imageFile('button.png'),
      previewUrl: 'blob:button',
    }])
    const host = imageHostFor(createDrafts, vi.fn(async () => ({ kind: 'success' })), {
      getSnapshot: () => ({}),
      subscribe: () => () => {},
    })
    const { container } = renderDock({ imageHost: host })
    const input = container.querySelector('[data-arch-image-input]') as HTMLInputElement
    const click = vi.spyOn(input, 'click')
    fireEvent.click(screen.getByLabelText(zh['chat.image.add']))
    expect(click).toHaveBeenCalledTimes(1)
    fireEvent.change(input, { target: { files: [imageFile('button.png')] } })
    expect(createDrafts).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.getByText('button.png')).toBeTruthy())
  })

  it('drops an image through the same intake path', async () => {
    const createDrafts = vi.fn(() => [{
      id: 'd1',
      kind: 'image',
      file: imageFile('drop.png'),
      previewUrl: 'blob:drop',
    }])
    const host = imageHostFor(createDrafts, vi.fn(async () => ({ kind: 'success' })), {
      getSnapshot: () => ({}),
      subscribe: () => () => {},
    })
    const { container } = renderDock({ imageHost: host })
    const prevented = fireEvent.drop(container.querySelector('[data-arch-chat-dock]')!, {
      dataTransfer: { files: [imageFile('drop.png')], items: [] },
    })
    expect(prevented).toBe(false)
    expect(createDrafts).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.getByText('drop.png')).toBeTruthy())
  })

  it('does not intercept or create drafts for a non-image paste', () => {
    const createDrafts = vi.fn()
    const host = imageHostFor(createDrafts, vi.fn(async () => ({ kind: 'success' })), {
      getSnapshot: () => ({}),
      subscribe: () => () => {},
    })
    const { container } = renderDock({ imageHost: host })
    const prevented = fireEvent.paste(container.querySelector('[data-arch-chat-dock]')!, {
      clipboardData: {
        files: [new File(['text'], 'note.txt', { type: 'text/plain' })],
        items: [],
      },
    })
    expect(prevented).toBe(true)
    expect(createDrafts).not.toHaveBeenCalled()
  })

  it('does not intercept image paste when the image host, capability, or binding is unavailable', () => {
    const createDrafts = vi.fn()
    const host = imageHostFor(createDrafts, vi.fn(async () => ({ kind: 'success' })), {
      getSnapshot: () => ({}),
      subscribe: () => () => {},
    })
    const hosts: Array<AgentChatImageHost | undefined> = [
      undefined,
      { ...host, capability: null, binding: undefined },
      { ...host, binding: undefined },
    ]
    for (const imageHost of hosts) {
      const { container, unmount } = renderDock({ imageHost })
      const prevented = fireEvent.paste(container.querySelector('[data-arch-chat-dock]')!, {
        clipboardData: { files: [imageFile('blocked.png')], items: [] },
      })
      expect(prevented).toBe(true)
      unmount()
    }
    expect(createDrafts).not.toHaveBeenCalled()
  })

  it('hides pending card when no interaction and hides feedback without optional service', () => {
    renderDock({ pendingInteraction: undefined, feedback: undefined })
    expect(document.querySelector('[data-arch-pending-card]')).toBeNull()
    expect(screen.queryByText(zh['chat.feedback'])).toBeNull()
  })

  it('creates one draft per selected image and sends all ids through the production sendSession path', async () => {
    const createDrafts = vi.fn()
      .mockReturnValueOnce([{ id: 'draft-1', kind: 'image', file: imageFile('a.png'), previewUrl: 'blob:a' }])
      .mockReturnValueOnce([{ id: 'draft-2', kind: 'image', file: imageFile('b.png'), previewUrl: 'blob:b' }])
    const sendSession = vi.fn(async () => ({ kind: 'success' }))
    const releaseDraftAttachment = vi.fn()
    const capability = probeConversationController({
      createDrafts,
      sendSession,
      releaseDraftAttachment,
      releaseDraftAttachments: vi.fn(),
      fileUploads: {
        getSnapshot: () => ({
          'draft-1': { status: 'ready', receiptId: 'r1' },
          'draft-2': { status: 'ready', receiptId: 'r2' },
        }),
        subscribe: () => () => {},
      },
      input: { for: () => ({ state: { getSnapshot: () => ({ phase: 'plain' }) } }) },
    })!
    const host: AgentChatImageHost = {
      capability,
      binding: { session: { id: 'session-face' } } as never,
      sessionId: 's1',
      uploadImages: true,
      eligible: true,
      permission: true,
      busy: false,
      loader: null,
    }
    const { container } = renderDock({ imageHost: host })
    fireEvent.change(container.querySelector('[data-arch-image-input]') as HTMLInputElement, {
      target: { files: [imageFile('a.png'), imageFile('b.png')] },
    })
    expect(createDrafts).toHaveBeenCalledTimes(2)
    expect(createDrafts.mock.calls[0]![1]).toHaveLength(1)
    await waitFor(() => expect(screen.getByText('a.png')).toBeTruthy())
    const sendButton = screen.getByLabelText(zh['chat.send']) as HTMLButtonElement
    expect(sendButton.disabled).toBe(false)
    fireEvent.click(sendButton)
    await waitFor(() => expect(sendSession).toHaveBeenCalledTimes(1))
    expect(sendSession).toHaveBeenCalledWith(
      { id: 'session-face' }, '', ['draft-1', 'draft-2'], 'queue', undefined, expect.any(Function),
    )
    expect(releaseDraftAttachment).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByText('a.png')).toBeNull())
  })

  it('releases earlier drafts when a later createDrafts call throws', async () => {
    const createDrafts = vi.fn()
      .mockReturnValueOnce([{ id: 'draft-1', kind: 'image', file: imageFile('a.png'), previewUrl: 'blob:a' }])
      .mockImplementationOnce(() => { throw new Error('boom') })
    const releaseDraftAttachment = vi.fn()
    const capability = probeConversationController({
      createDrafts,
      sendSession: vi.fn(async () => ({ kind: 'success' })),
      releaseDraftAttachment,
      releaseDraftAttachments: vi.fn(),
      fileUploads: { getSnapshot: () => ({}), subscribe: () => () => {} },
      input: { for: () => ({ state: { getSnapshot: () => ({ phase: 'plain' }) } }) },
    })!
    const host: AgentChatImageHost = {
      capability,
      binding: { session: {} } as never,
      sessionId: 's1',
      uploadImages: true,
      eligible: true,
      permission: true,
      busy: false,
      loader: null,
    }
    const { container } = renderDock({ imageHost: host })
    fireEvent.change(container.querySelector('[data-arch-image-input]') as HTMLInputElement, {
      target: { files: [imageFile('a.png'), imageFile('b.png')] },
    })
    await waitFor(() => expect(releaseDraftAttachment).toHaveBeenCalledWith('draft-1'))
    expect(createDrafts).toHaveBeenCalledTimes(2)
    expect(screen.queryByText('a.png')).toBeNull()
    expect(screen.getByText(zh['chat.sendFailed'])).toBeTruthy()
  })

  it('does not create drafts for non-image selection', () => {
    const createDrafts = vi.fn()
    const capability = probeConversationController({
      createDrafts,
      sendSession: vi.fn(),
      releaseDraftAttachment: vi.fn(),
      releaseDraftAttachments: vi.fn(),
      fileUploads: { getSnapshot: () => ({}), subscribe: () => () => {} },
      input: { for: () => ({ state: { getSnapshot: () => ({ phase: 'plain' }) } }) },
    })!
    const host: AgentChatImageHost = {
      capability,
      binding: { session: {} } as never,
      sessionId: 's1',
      uploadImages: true,
      eligible: true,
      permission: true,
      busy: false,
      loader: null,
    }
    const { container } = renderDock({ imageHost: host })
    fireEvent.change(container.querySelector('[data-arch-image-input]') as HTMLInputElement, {
      target: { files: [new File(['a'], 'a.txt', { type: 'text/plain' })] },
    })
    expect(createDrafts).not.toHaveBeenCalled()
    expect(screen.getByText(zh['image.nonImage'])).toBeTruthy()
  })

  it('releases an upload-failed draft immediately without retaining a retry state', async () => {
    const createDrafts = vi.fn(() => [{
      id: 'd1',
      kind: 'image',
      file: imageFile('p.png'),
      previewUrl: 'blob:host-draft',
    }])
    const releaseDraftAttachment = vi.fn()
    const capability = probeConversationController({
      createDrafts,
      sendSession: vi.fn(async () => ({ kind: 'success' })),
      releaseDraftAttachment,
      releaseDraftAttachments: vi.fn(),
      fileUploads: {
        getSnapshot: () => ({ d1: { status: 'error', message: 'host refused' } }),
        subscribe: () => () => {},
      },
      input: { for: () => ({ state: { getSnapshot: () => ({ phase: 'plain' }) } }) },
    })!
    const host: AgentChatImageHost = {
      capability,
      binding: { session: {} } as never,
      sessionId: 's1',
      uploadImages: true,
      eligible: true,
      permission: true,
      busy: false,
      loader: null,
    }
    const { container } = renderDock({ imageHost: host })
    fireEvent.change(container.querySelector('[data-arch-image-input]') as HTMLInputElement, {
      target: { files: [imageFile('p.png')] },
    })
    await waitFor(() => expect(releaseDraftAttachment).toHaveBeenCalledWith('d1'))
    await waitFor(() => expect(screen.queryByText('p.png')).toBeNull())
    expect(screen.getByText(zh['chat.image.uploadFailed'])).toBeTruthy()
    expect(container.querySelector('[data-arch-upload-tray]')).toBeNull()
    expect(screen.queryByText('重试')).toBeNull()
  })
})

describe('chat image display scope', () => {
  const attachment = {
    attachmentId: 'att-1',
    mediaType: 'image/png',
    bytes: 1,
    width: 1,
    height: 1,
    name: 'pic.png',
  }
  const images = [{ attachment, label: 'pic.png' }]

  function pendingLoader() {
    const pending: Array<(url: string) => void> = []
    const load = vi.fn(() => new Promise<string>((resolve) => { pending.push(resolve) }))
    const loader = { load, peek: vi.fn(), dispose: vi.fn() } as unknown as ChatImageLoader
    return { loader, load, pending }
  }

  function displayHost(overrides: Partial<AgentChatImageHost> = {}): AgentChatImageHost {
    return {
      capability: null,
      binding: undefined,
      sessionId: 's1',
      uploadImages: true,
      eligible: true,
      permission: true,
      busy: false,
      loader: null,
      ...overrides,
    }
  }

  it('clears the resolved preview before reloading after a session/binding switch', async () => {
    const first = pendingLoader()
    const second = pendingLoader()
    const { container, rerender } = render(
      <ChatImageGroup
        images={images}
        imageHost={displayHost({ sessionId: 's1', binding: { session: {} } as never, loader: first.loader })}
        t={t}
      />,
    )
    expect(first.load).toHaveBeenCalledTimes(1)
    first.pending[0]!('blob:old-session')
    await waitFor(() => expect(container.querySelector('img')?.getAttribute('src')).toBe('blob:old-session'))
    rerender(
      <ChatImageGroup
        images={images}
        imageHost={displayHost({ sessionId: 's2', binding: { session: {} } as never, loader: second.loader })}
        t={t}
      />,
    )
    expect(container.querySelector('img')).toBeNull()
    expect(second.load).toHaveBeenCalledTimes(1)
    second.pending[0]!('blob:new-session')
    await waitFor(() => expect(container.querySelector('img')?.getAttribute('src')).toBe('blob:new-session'))
  })

  it('clears the resolved preview before reloading when image content capability changes', async () => {
    const first = pendingLoader()
    const host = displayHost({ sessionId: 's1', binding: { session: {} } as never, loader: first.loader })
    const { container, rerender } = render(
      <ChatImageGroup images={images} imageHost={{ ...host, capability: {} as never }} t={t} />,
    )
    first.pending[0]!('blob:old-capability')
    await waitFor(() => expect(container.querySelector('img')?.getAttribute('src')).toBe('blob:old-capability'))
    rerender(
      <ChatImageGroup images={images} imageHost={{ ...host, capability: {} as never }} t={t} />,
    )
    expect(container.querySelector('img')).toBeNull()
    expect(first.load).toHaveBeenCalledTimes(2)
    first.pending[1]!('blob:new-capability')
    await waitFor(() => expect(container.querySelector('img')?.getAttribute('src')).toBe('blob:new-capability'))
  })
})

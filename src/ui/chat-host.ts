/**
 * Host-adapter helpers for the companion chat: image admission, draft/send
 * lifecycle over the official ConversationController contract, thin durable
 * image loading, and pending-interaction reveal. No official feature value is
 * imported; capabilities are probed at runtime.
 * @module dsh-harness-arch-model-bundle/ui/chat-host
 */

import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type {
  ConversationController,
  DraftAttachmentId,
  MessageImageSource,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { AssistantBlock, ConversationNode } from '@deepseek-ai/dsh-client-ui-conversation/client'

export type ChatImageAttachmentRef = Extract<MessageImageSource, { readonly attachment: unknown }>['attachment']

export interface ImageLimitsLike {
  readonly mediaTypes: readonly string[]
  readonly maxImagesPerMessage: number
  readonly maxImageBytes: number
  readonly maxMessageImageBytes: number
}

export const DEFAULT_IMAGE_MEDIA_TYPES: readonly string[] = [
  'image/png', 'image/jpeg', 'image/webp', 'image/gif',
]

export type ImageIntakeError =
  | 'image.nonImage'
  | 'image.directory'
  | 'image.tooMany'
  | 'image.fileTooLarge'
  | 'image.totalTooLarge'
  | 'image.empty'

export interface ImageAdmissionResult {
  readonly ok: boolean
  readonly files: readonly File[]
  readonly error?: ImageIntakeError
}

/**
 * Admit only image files. Non-images and directories are rejected before any
 * createDrafts call. Limits mirror the main composer; an absent limits
 * projection falls through to the Host instead of permanently disabling.
 */
export function admitImageFiles(
  files: readonly File[],
  options: {
    readonly limits?: ImageLimitsLike | undefined
    readonly directories?: ReadonlySet<File> | undefined
    readonly existingImageCount?: number | undefined
    readonly existingImageBytes?: number | undefined
  } = {},
): ImageAdmissionResult {
  if (files.length === 0) return { ok: false, files: [], error: 'image.empty' }
  if (files.some(file => options.directories?.has(file))) {
    return { ok: false, files: [], error: 'image.directory' }
  }
  const mediaTypes = options.limits?.mediaTypes ?? DEFAULT_IMAGE_MEDIA_TYPES
  const images = files.filter(file => mediaTypes.includes(file.type))
  if (images.length !== files.length) return { ok: false, files: [], error: 'image.nonImage' }
  if (options.limits !== undefined) {
    const limits = options.limits
    if ((options.existingImageCount ?? 0) + images.length > limits.maxImagesPerMessage) {
      return { ok: false, files: [], error: 'image.tooMany' }
    }
    if (images.some(file => file.size > limits.maxImageBytes)) {
      return { ok: false, files: [], error: 'image.fileTooLarge' }
    }
    const total = (options.existingImageBytes ?? 0) + images.reduce((sum, file) => sum + file.size, 0)
    if (total > limits.maxMessageImageBytes) return { ok: false, files: [], error: 'image.totalTooLarge' }
  }
  return { ok: true, files: images }
}

type ImageCapableConversation = ConversationController

/** Runtime-probed capability face over the Host ConversationController. */
export interface ChatConversationCapability {
  readonly conversation: ImageCapableConversation
  readInputPhase(binding: SessionBinding): string
  readComposerBlock(binding: SessionBinding): boolean
  readUploads(): Readonly<Record<string, unknown>>
  subscribeUploads(listener: () => void): () => void
}

function isImageCapable(value: unknown): value is ImageCapableConversation {
  if (value === null || typeof value !== 'object') return false
  const candidate = value as Partial<ImageCapableConversation>
  const uploads = candidate.fileUploads as { getSnapshot?: unknown; subscribe?: unknown } | undefined
  const input = candidate.input as { for?: unknown } | undefined
  return typeof candidate.createDrafts === 'function'
    && typeof candidate.sendSession === 'function'
    && typeof candidate.releaseDraftAttachment === 'function'
    && typeof candidate.releaseDraftAttachments === 'function'
    && typeof uploads?.getSnapshot === 'function'
    && typeof uploads?.subscribe === 'function'
    && typeof input?.for === 'function'
}

/** Probe required ConversationController methods; absence hides image entry. */
const capabilityCache = new WeakMap<object, ChatConversationCapability>()

export function probeConversationController(value: unknown): ChatConversationCapability | null {
  if (!isImageCapable(value)) return null
  const cached = capabilityCache.get(value as object)
  if (cached !== undefined) return cached
  const capability: ChatConversationCapability = {
    conversation: value,
    readInputPhase(binding) {
      try {
        const input = value.input.for(binding.ctx as never)
        const state = input.state as { getSnapshot?: () => { phase?: string } } | undefined
        return state?.getSnapshot?.().phase ?? 'plain'
      } catch {
        return 'unavailable'
      }
    },
    readComposerBlock(binding) {
      const blocks = value.blocks as {
        readonly storeFor?: (sessionId: typeof binding.sessionId) => {
          readonly getSnapshot?: () => unknown
        }
      } | undefined
      try {
        return blocks?.storeFor?.(binding.sessionId)?.getSnapshot?.() !== undefined
      } catch {
        return false
      }
    },
    readUploads: () => value.fileUploads.getSnapshot() as unknown as Readonly<Record<string, unknown>>,
    subscribeUploads: listener => value.fileUploads.subscribe(listener),
  }
  capabilityCache.set(value as object, capability)
  return capability
}

function releaseDraftIds(
  conversation: ImageCapableConversation,
  ids: readonly DraftAttachmentId[],
): void {
  for (const id of ids) {
    try {
      conversation.releaseDraftAttachment(id)
    } catch {
      // Best-effort per-item release; one failed release must not skip the rest.
    }
  }
}

/** Wait until every upload-backed draft is ready; absent entries send inline. */
function waitForUploads(
  capability: ChatConversationCapability,
  ids: readonly DraftAttachmentId[],
): Promise<void> {
  return new Promise((resolve, reject) => {
    let finished = false
    let unsubscribe: (() => void) | undefined
    const finish = (error?: Error): void => {
      if (finished) return
      finished = true
      unsubscribe?.()
      if (error !== undefined) reject(error)
      else resolve()
    }
    const check = (): void => {
      if (finished) return
      const uploads = capability.readUploads() as Readonly<Record<string, {
        readonly status?: string
        readonly message?: string
      } | undefined>>
      for (const id of ids) {
        const upload = uploads[id]
        if (upload === undefined) continue
        if (upload.status === 'error') {
          finish(new Error(upload.message ?? 'image upload failed'))
          return
        }
        if (upload.status !== 'ready') return
      }
      finish()
    }
    unsubscribe = capability.subscribeUploads(check)
    check()
  })
}

async function submitAccepted(
  conversation: ImageCapableConversation,
  binding: SessionBinding,
  text: string,
  ids: readonly DraftAttachmentId[],
  signal?: AbortSignal,
): Promise<ImageSendResult> {
  let accepted = false
  try {
    const outcome = await conversation.sendSession(
      binding.session,
      text,
      ids,
      'queue',
      signal,
      () => { accepted = true },
    )
    if (accepted || outcome.kind === 'success') {
      return { ok: true, attachmentIds: ids }
    }
    releaseDraftIds(conversation, ids)
    return { ok: false, stage: 'send', error: 'send failed', keptText: true }
  } catch (error) {
    if (accepted) return { ok: true, attachmentIds: ids }
    releaseDraftIds(conversation, ids)
    return {
      ok: false,
      stage: 'send',
      error: error instanceof Error ? error.message : String(error),
      keptText: true,
    }
  }
}

export type ImageSendResult =
  | { readonly ok: true; readonly attachmentIds: readonly DraftAttachmentId[] }
  | {
    readonly ok: false
    readonly stage: 'upload' | 'send'
    readonly error: string
    readonly keptText: true
  }

export interface SendPreparedImagesArgs {
  readonly capability: ChatConversationCapability
  readonly binding: SessionBinding
  readonly attachmentIds: readonly DraftAttachmentId[]
  readonly text: string
  readonly uploadImages: boolean
  readonly signal?: AbortSignal | undefined
}

/**
 * Send drafts already created at intake: wait for all upload-backed drafts to
 * be ready, submit through sendSession queue, and release only on failure
 * before Host acceptance. Accepted ids belong to the official echo.
 */
export async function sendPreparedImages(args: SendPreparedImagesArgs): Promise<ImageSendResult> {
  if (args.attachmentIds.length === 0) return { ok: true, attachmentIds: [] }
  if (args.uploadImages) {
    try {
      await waitForUploads(args.capability, args.attachmentIds)
    } catch (error) {
      releaseDraftIds(args.capability.conversation, args.attachmentIds)
      return {
        ok: false,
        stage: 'upload',
        error: error instanceof Error ? error.message : String(error),
        keptText: true,
      }
    }
  }
  return submitAccepted(
    args.capability.conversation,
    args.binding,
    args.text,
    args.attachmentIds,
    args.signal,
  )
}

export interface ChatImageLoaderOptions {
  readonly readAttachment: (attachment: ChatImageAttachmentRef) => Promise<
    | { readonly ok: true; readonly value: { readonly attachment: ChatImageAttachmentRef; readonly data: Uint8Array } }
    | { readonly ok: false; readonly error: { readonly message?: string } }
  >
  readonly createObjectURL?: (blob: Blob) => string
  readonly revokeObjectURL?: (url: string) => void
}

interface LoaderEntry {
  url?: string
  readonly promise: Promise<string>
  readonly reject: (error: Error) => void
  disposed: boolean
}

/**
 * Thin per-binding durable-image loader: dedupes by attachmentId including
 * in-flight reads, creates only its own object URLs, and revokes them on
 * session switch/dispose. PendingSubmission preview URLs never enter it.
 */
export class ChatImageLoader {
  private readonly entries = new Map<string, LoaderEntry>()
  private disposed = false

  constructor(private readonly options: ChatImageLoaderOptions) {}

  peek(attachment: ChatImageAttachmentRef): string | undefined {
    return this.entries.get(attachment.attachmentId)?.url
  }

  load(attachment: ChatImageAttachmentRef): Promise<string> {
    if (this.disposed) return Promise.reject(new Error('image loader disposed'))
    const key = attachment.attachmentId
    const existing = this.entries.get(key)
    if (existing !== undefined) return existing.promise
    const create = this.options.createObjectURL ?? ((blob: Blob) => URL.createObjectURL(blob))
    const revoke = this.options.revokeObjectURL ?? ((url: string) => URL.revokeObjectURL(url))
    let resolvePromise!: (url: string) => void
    let rejectPromise!: (error: Error) => void
    const promise = new Promise<string>((resolve, reject) => {
      resolvePromise = resolve
      rejectPromise = reject
    })
    void promise.catch(() => {})
    const entry: LoaderEntry = {
      disposed: false,
      promise,
      reject: rejectPromise,
    }
    this.entries.set(key, entry)
    const fail = (error: unknown): void => {
      if (!entry.disposed && !this.disposed) {
        rejectPromise(error instanceof Error ? error : new Error(String(error)))
      }
    }
    try {
      this.options.readAttachment(attachment).then((result) => {
        if (entry.disposed || this.disposed) return
        if (!result.ok) {
          fail(new Error(result.error.message ?? 'image read failed'))
          return
        }
        const buffer = result.value.data as unknown as BlobPart
        const url = create(new Blob([buffer], { type: attachment.mediaType }))
        if (entry.disposed || this.disposed) {
          revoke(url)
          return
        }
        entry.url = url
        resolvePromise(url)
      }, fail)
    } catch (error) {
      fail(error)
    }
    return promise
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    const revoke = this.options.revokeObjectURL ?? ((url: string) => URL.revokeObjectURL(url))
    for (const entry of this.entries.values()) {
      entry.disposed = true
      if (entry.url !== undefined) {
        revoke(entry.url)
      } else {
        entry.reject(new Error('image loader disposed'))
      }
    }
    this.entries.clear()
  }
}

function isImageRef(value: unknown): value is ChatImageAttachmentRef {
  return value !== null && typeof value === 'object'
    && typeof (value as { attachmentId?: unknown }).attachmentId === 'string'
    && typeof (value as { mediaType?: unknown }).mediaType === 'string'
}

/** Collect durable image sources from one user/steering content block list. */
export function collectContentImages(content: readonly unknown[]): MessageImageSource[] {
  const out: MessageImageSource[] = []
  for (const block of content) {
    if (block === null || typeof block !== 'object') continue
    const typed = block as { type?: unknown; attachment?: unknown }
    if (typed.type === 'image' && isImageRef(typed.attachment)) {
      out.push({
        attachment: typed.attachment,
        ...(typed.attachment.name === undefined ? {} : { label: typed.attachment.name }),
      })
    }
  }
  return out
}

/** Collect assistant image blocks; tool results and unknown blocks are ignored. */
export function collectAssistantImages(blocks: readonly AssistantBlock[]): MessageImageSource[] {
  const out: MessageImageSource[] = []
  for (const block of blocks) {
    if (block.kind === 'image' && isImageRef(block.attachment)) {
      out.push({
        attachment: block.attachment,
        ...(block.attachment.name === undefined ? {} : { label: block.attachment.name }),
      })
    }
  }
  return out
}

export interface PendingEchoView {
  readonly requestId: string
  readonly text: string
  readonly images: readonly MessageImageSource[]
}

/** Extract placement=transcript echoes and their read-only preview sources. */
export function collectPendingEchoes(pending: readonly {
  readonly requestId: string
  readonly placement: string
  readonly text: string
  readonly attachments: readonly unknown[]
}[]): PendingEchoView[] {
  return pending.filter(item => item.placement === 'transcript').map(item => ({
    requestId: item.requestId,
    text: item.text,
    images: item.attachments.flatMap((raw) => {
      if (raw === null || typeof raw !== 'object') return []
      const attachment = raw as { type?: unknown; value?: { previewUrl?: unknown; name?: unknown; width?: unknown; height?: unknown } }
      if (attachment.type !== 'image' || typeof attachment.value?.previewUrl !== 'string') return []
      return [{
        preview: {
          url: attachment.value.previewUrl,
          ...(typeof attachment.value.name === 'string' ? { name: attachment.value.name } : {}),
          ...(typeof attachment.value.width === 'number' ? { width: attachment.value.width } : {}),
          ...(typeof attachment.value.height === 'number' ? { height: attachment.value.height } : {}),
        },
      } satisfies MessageImageSource]
    }),
  }))
}

/** Whether a durable node already carries the echo's rpc identity. */
export function nodeCarriesRequestId(node: ConversationNode, requestId: string): boolean {
  if (node.kind !== 'user' && node.kind !== 'steering') return false
  const source = node.source as { rpcId?: unknown; kind?: unknown } | undefined
  return source?.kind === 'user' && source.rpcId === requestId
}

export type PendingKind = 'approval' | 'question' | 'unknown'

export interface PendingInteractionOptionView {
  readonly label: string
  readonly description?: string
}

export interface PendingInteractionQuestionView {
  readonly id: string
  readonly question: string
  readonly detail?: string
  readonly multiSelect?: boolean
  readonly options?: readonly PendingInteractionOptionView[]
}

export interface PendingQuestionAnswerItemView {
  readonly id: string
  readonly selected: readonly string[]
  readonly custom?: string
}

export type PendingApprovalDecisionView = 'allowed-once' | 'rejected'

/** Runtime pending interaction fields consumed by the companion-chat card. */
export interface PendingInteractionView {
  readonly key: string
  readonly kind: string
  readonly questions?: readonly PendingInteractionQuestionView[]
  readonly toolName?: string
  readonly reason?: string
  readonly displayReason?: Readonly<Record<string, string>>
}

export function classifyPendingInteraction(kind: string | undefined): PendingKind {
  return kind === 'approval' || kind === 'question' ? kind : 'unknown'
}

export interface RevealMainChatPorts {
  readonly sessionId: string
  readonly getBinding: (sessionId: string) => { readonly ctx: unknown } | undefined
  readonly openSession?: ((sessionId: string) => void) | undefined
  readonly tabsIn: (sessionId: string) => readonly { readonly id: string; readonly kind: string }[]
  readonly hide: (tabId: string) => void
  readonly isExpanded?: (() => boolean) | undefined
  readonly toggleExpanded?: (() => void) | undefined
  readonly isFullscreen?: (() => boolean) | undefined
  readonly exitFullscreen?: (() => void) | undefined
  readonly archModelKind: string
  readonly waitForLayout?: (() => Promise<Element | null>) | undefined
  readonly focusInput: (sessionCtx: unknown) => void
  readonly activeElement?: (() => Element | null) | undefined
  readonly findComposerSeat?: (() => Element | null) | undefined
}

/**
 * Reveal the main chat composer: capture binding, optional openSession then
 * re-resolve binding, hide the arch tab (or collapse fallback), wait for the
 * composer seat, scroll/focus, and verify document.activeElement is inside it.
 */
export async function revealMainChat(ports: RevealMainChatPorts): Promise<{ readonly ok: boolean; readonly error?: string }> {
  const before = ports.getBinding(ports.sessionId)
  if (before === undefined) return { ok: false, error: 'binding unavailable' }
  try {
    ports.openSession?.(ports.sessionId)
    const after = ports.getBinding(ports.sessionId) ?? before
    const tab = ports.tabsIn(ports.sessionId).find(candidate => candidate.kind === ports.archModelKind)
    let hiddenViaTab = false
    if (tab !== undefined) {
      try {
        ports.hide(tab.id)
        hiddenViaTab = true
      } catch { hiddenViaTab = false }
    }
    if (!hiddenViaTab) {
      if (ports.isFullscreen?.() === true) ports.exitFullscreen?.()
      if (ports.isExpanded?.() === true) ports.toggleExpanded?.()
    }
    const seat = await (ports.waitForLayout?.() ?? Promise.resolve(ports.findComposerSeat?.() ?? null))
    if (seat === null) return { ok: false, error: 'composer seat not found' }
    const seatElement = seat as Element
    if (typeof seatElement.scrollIntoView === 'function') seatElement.scrollIntoView({ block: 'nearest' })
    ports.focusInput(after.ctx)
    const active = ports.activeElement?.() ?? (typeof document === 'undefined' ? null : document.activeElement)
    if (active === null || !seatElement.contains(active)) return { ok: false, error: 'composer focus not confirmed' }
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

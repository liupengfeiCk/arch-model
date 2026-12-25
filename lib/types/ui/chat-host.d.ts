/**
 * Host-adapter helpers for the companion chat: image admission, draft/send
 * lifecycle over the official ConversationController contract, thin durable
 * image loading, and pending-interaction reveal. No official feature value is
 * imported; capabilities are probed at runtime.
 * @module dsh-harness-arch-model-bundle/ui/chat-host
 */
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client';
import type { ConversationController, DraftAttachmentId, MessageImageSource } from '@deepseek-ai/dsh-client-ui-conversation/client';
import type { AssistantBlock, ConversationNode } from '@deepseek-ai/dsh-client-ui-conversation/client';
export type ChatImageAttachmentRef = Extract<MessageImageSource, {
    readonly attachment: unknown;
}>['attachment'];
export interface ImageLimitsLike {
    readonly mediaTypes: readonly string[];
    readonly maxImagesPerMessage: number;
    readonly maxImageBytes: number;
    readonly maxMessageImageBytes: number;
}
export declare const DEFAULT_IMAGE_MEDIA_TYPES: readonly string[];
export type ImageIntakeError = 'image.nonImage' | 'image.directory' | 'image.tooMany' | 'image.fileTooLarge' | 'image.totalTooLarge' | 'image.empty';
export interface ImageAdmissionResult {
    readonly ok: boolean;
    readonly files: readonly File[];
    readonly error?: ImageIntakeError;
}
/**
 * Admit only image files. Non-images and directories are rejected before any
 * createDrafts call. Limits mirror the main composer; an absent limits
 * projection falls through to the Host instead of permanently disabling.
 */
export declare function admitImageFiles(files: readonly File[], options?: {
    readonly limits?: ImageLimitsLike | undefined;
    readonly directories?: ReadonlySet<File> | undefined;
    readonly existingImageCount?: number | undefined;
    readonly existingImageBytes?: number | undefined;
}): ImageAdmissionResult;
type ImageCapableConversation = ConversationController;
/** Runtime-probed capability face over the Host ConversationController. */
export interface ChatConversationCapability {
    readonly conversation: ImageCapableConversation;
    readInputPhase(binding: SessionBinding): string;
    readComposerBlock(binding: SessionBinding): boolean;
    readUploads(): Readonly<Record<string, unknown>>;
    subscribeUploads(listener: () => void): () => void;
}
export declare function probeConversationController(value: unknown): ChatConversationCapability | null;
export type ImageSendResult = {
    readonly ok: true;
    readonly attachmentIds: readonly DraftAttachmentId[];
} | {
    readonly ok: false;
    readonly stage: 'upload' | 'send';
    readonly error: string;
    readonly keptText: true;
};
export interface SendPreparedImagesArgs {
    readonly capability: ChatConversationCapability;
    readonly binding: SessionBinding;
    readonly attachmentIds: readonly DraftAttachmentId[];
    readonly text: string;
    readonly uploadImages: boolean;
    readonly signal?: AbortSignal | undefined;
}
/**
 * Send drafts already created at intake: wait for all upload-backed drafts to
 * be ready, submit through sendSession queue, and release only on failure
 * before Host acceptance. Accepted ids belong to the official echo.
 */
export declare function sendPreparedImages(args: SendPreparedImagesArgs): Promise<ImageSendResult>;
export interface ChatImageLoaderOptions {
    readonly readAttachment: (attachment: ChatImageAttachmentRef) => Promise<{
        readonly ok: true;
        readonly value: {
            readonly attachment: ChatImageAttachmentRef;
            readonly data: Uint8Array;
        };
    } | {
        readonly ok: false;
        readonly error: {
            readonly message?: string;
        };
    }>;
    readonly createObjectURL?: (blob: Blob) => string;
    readonly revokeObjectURL?: (url: string) => void;
}
/**
 * Thin per-binding durable-image loader: dedupes by attachmentId including
 * in-flight reads, creates only its own object URLs, and revokes them on
 * session switch/dispose. PendingSubmission preview URLs never enter it.
 */
export declare class ChatImageLoader {
    private readonly options;
    private readonly entries;
    private disposed;
    constructor(options: ChatImageLoaderOptions);
    peek(attachment: ChatImageAttachmentRef): string | undefined;
    load(attachment: ChatImageAttachmentRef): Promise<string>;
    dispose(): void;
}
/** Collect durable image sources from one user/steering content block list. */
export declare function collectContentImages(content: readonly unknown[]): MessageImageSource[];
/** Collect assistant image blocks; tool results and unknown blocks are ignored. */
export declare function collectAssistantImages(blocks: readonly AssistantBlock[]): MessageImageSource[];
export interface PendingEchoView {
    readonly requestId: string;
    readonly text: string;
    readonly images: readonly MessageImageSource[];
}
/** Extract placement=transcript echoes and their read-only preview sources. */
export declare function collectPendingEchoes(pending: readonly {
    readonly requestId: string;
    readonly placement: string;
    readonly text: string;
    readonly attachments: readonly unknown[];
}[]): PendingEchoView[];
/** Whether a durable node already carries the echo's rpc identity. */
export declare function nodeCarriesRequestId(node: ConversationNode, requestId: string): boolean;
export type PendingKind = 'approval' | 'question' | 'unknown';
export interface PendingInteractionOptionView {
    readonly label: string;
    readonly description?: string;
}
export interface PendingInteractionQuestionView {
    readonly id: string;
    readonly question: string;
    readonly detail?: string;
    readonly multiSelect?: boolean;
    readonly options?: readonly PendingInteractionOptionView[];
}
export interface PendingQuestionAnswerItemView {
    readonly id: string;
    readonly selected: readonly string[];
    readonly custom?: string;
}
export type PendingApprovalDecisionView = 'allowed-once' | 'rejected';
/** Runtime pending interaction fields consumed by the companion-chat card. */
export interface PendingInteractionView {
    readonly key: string;
    readonly kind: string;
    readonly questions?: readonly PendingInteractionQuestionView[];
    readonly toolName?: string;
    readonly reason?: string;
    readonly displayReason?: Readonly<Record<string, string>>;
}
export declare function classifyPendingInteraction(kind: string | undefined): PendingKind;
export interface RevealMainChatPorts {
    readonly sessionId: string;
    readonly getBinding: (sessionId: string) => {
        readonly ctx: unknown;
    } | undefined;
    readonly openSession?: ((sessionId: string) => void) | undefined;
    readonly tabsIn: (sessionId: string) => readonly {
        readonly id: string;
        readonly kind: string;
    }[];
    readonly hide: (tabId: string) => void;
    readonly isExpanded?: (() => boolean) | undefined;
    readonly toggleExpanded?: (() => void) | undefined;
    readonly isFullscreen?: (() => boolean) | undefined;
    readonly exitFullscreen?: (() => void) | undefined;
    readonly archModelKind: string;
    readonly waitForLayout?: (() => Promise<Element | null>) | undefined;
    readonly focusInput: (sessionCtx: unknown) => void;
    readonly activeElement?: (() => Element | null) | undefined;
    readonly findComposerSeat?: (() => Element | null) | undefined;
}
/**
 * Reveal the main chat composer: capture binding, optional openSession then
 * re-resolve binding, hide the arch tab (or collapse fallback), wait for the
 * composer seat, scroll/focus, and verify document.activeElement is inside it.
 */
export declare function revealMainChat(ports: RevealMainChatPorts): Promise<{
    readonly ok: boolean;
    readonly error?: string;
}>;
export {};
//# sourceMappingURL=chat-host.d.ts.map
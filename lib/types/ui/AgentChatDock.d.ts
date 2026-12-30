/**
 * `AgentChatDock`: resizable companion main-agent conversation pane docked
 * right beside the Mermaid architecture canvas.
 *
 * Design invariant: reads the active Session's live transcript directly via
 * `useConversation(s => s.views.get('chat')?.legacy)` and submits through
 * `actx.conversation.send` without mounting a second Lexical `DraftEditor`
 * (avoiding focus/root-element collisions with the host's main composer).
 * Automatically carries current diagram / selected-node focus context and
 * integrates hybrid voice dictation.
 * @module dsh-harness-arch-model-bundle/ui/AgentChatDock
 */
import type { ConversationNode, PartialAssistant, RunningToolCall } from '@deepseek-ai/dsh-client-ui-conversation/client';
import type { MessageImageLoader, MessageImageSource } from '@deepseek-ai/dsh-client-ui-conversation/client';
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client';
import { type ReactNode } from 'react';
import type { BoardClient } from './BoardClient.ts';
import type { ArchModelLocaleKey } from './locales.ts';
import { type ChatConversationCapability, type ChatImageLoader, type ImageLimitsLike, type PendingApprovalDecisionView, type PendingInteractionView, type PendingQuestionAnswerItemView } from './chat-host.ts';
import { type DiagramSelectionItem } from './selection-context.ts';
export declare const CHAT_DOCK_WIDTH_STORAGE_KEY = "archModel.chatDockWidth.v1";
export declare const DEFAULT_CHAT_DOCK_WIDTH = 360;
export declare const MIN_CHAT_DOCK_WIDTH = 260;
export declare const MAX_CHAT_DOCK_WIDTH = 640;
export interface DiagramChatFocus {
    readonly diagramPath: string | null;
    readonly selectedTargets: readonly string[];
    readonly selectionItems?: readonly DiagramSelectionItem[] | undefined;
    readonly activeProposalId: string | null;
    readonly diagramMermaid?: string | null | undefined;
}
/** Prefer explicit selection items; accept the legacy single-diagram shape for callers/tests. */
export declare function selectionItemsOfFocus(focus: DiagramChatFocus): readonly DiagramSelectionItem[];
/**
 * Extract concise technical vocabulary (selected node IDs, diagram filename,
 * Mermaid node IDs & PascalCase/camelCase identifiers) as ASR hotwords so
 * local/cloud speech models accurately transcribe code & architecture terms.
 */
export declare function buildDiagramVoicePrompt(focus: DiagramChatFocus): string;
/** Structural slice matching DSH `ChatSnapshot.legacy`. */
export interface CompanionChatLegacySlice {
    readonly nodes: readonly ConversationNode[];
    readonly partial: PartialAssistant | null;
    readonly runningCalls: readonly RunningToolCall[];
}
export interface AgentChatDockProps {
    readonly sessionId: string;
    readonly running: boolean;
    readonly legacy: CompanionChatLegacySlice | undefined;
    readonly focus: DiagramChatFocus;
    readonly wire: BoardClient;
    readonly onSendMessage: (prompt: string) => Promise<boolean>;
    readonly onStopSession?: (() => Promise<boolean>) | undefined;
    readonly onClose: () => void;
    readonly focusSignal?: number | undefined;
    readonly onRemoveSelection?: ((key: string) => void) | undefined;
    readonly onClearSelection?: (() => void) | undefined;
    readonly t: (key: ArchModelLocaleKey) => string;
    readonly imageHost?: AgentChatImageHost | undefined;
    readonly pendingInteraction?: PendingInteractionView | undefined;
    readonly onSubmitQuestionAnswer?: ((key: string, answers: readonly PendingQuestionAnswerItemView[]) => Promise<void>) | undefined;
    readonly onSubmitApprovalDecision?: ((key: string, decision: PendingApprovalDecisionView) => Promise<void>) | undefined;
    readonly onRevealMainChat?: (() => Promise<{
        readonly ok: boolean;
        readonly error?: string;
    }>) | undefined;
    readonly feedback?: {
        readonly available: boolean;
        readonly open: () => Promise<boolean>;
    } | undefined;
    readonly pendingSubmissions?: readonly {
        readonly requestId: string;
        readonly placement: string;
        readonly text: string;
        readonly attachments: readonly unknown[];
    }[] | undefined;
}
export interface AgentChatImageHost {
    readonly capability: ChatConversationCapability | null;
    readonly binding: SessionBinding | undefined;
    readonly sessionId: string;
    readonly uploadImages: boolean;
    readonly eligible: boolean;
    readonly permission: boolean;
    readonly busy: boolean;
    readonly limits?: ImageLimitsLike | undefined;
    readonly loader: ChatImageLoader | null;
    readonly renderImages?: ((props: {
        readonly images: readonly MessageImageSource[];
        readonly loadImage: MessageImageLoader;
    }) => ReactNode) | undefined;
}
/** Compose outgoing message with an optional crisp single-line diagram focus header. */
export declare function composeDiagramChatPrompt(text: string, focus: DiagramChatFocus, attachContext: boolean): string;
/** Split our own auto-prepended diagram context tag from a user message for clean bubble display. */
export declare function splitDiagramContextHeader(raw: string): {
    readonly contextTag: string | null;
    readonly body: string;
};
export declare function ChatImageGroup({ images, imageHost, t, }: {
    readonly images: readonly MessageImageSource[];
    readonly imageHost: AgentChatImageHost | undefined;
    readonly t: (key: ArchModelLocaleKey) => string;
}): ReactNode;
export declare function AgentChatDock(props: AgentChatDockProps): ReactNode;

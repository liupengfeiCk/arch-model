/**
 * `ArchWebView`: right-sidebar tab body for `.arch/` directory-tree navigation,
 * live Mermaid diagram visualization with zoom/pan, clickable cross-diagram links,
 * Git-driven visual change highlighting (tree `A`/`M`, node `+`/`~`, line diff),
 * and full-lifecycle threaded collaboration annotations (`%% @review` + `%% @reply`).
 * Mirrors `ArchWebView` in `.arch/arch-model/flow.mmd`, `seq.mmd`, `class.mmd`.
 * @module dsh-harness-arch-model-bundle/ui/ArchWebView
 */
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client';
import { type ReactNode } from 'react';
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client';
import { type BoardClient } from './BoardClient.ts';
import { type ChatConversationCapability, type PendingApprovalDecisionView, type PendingInteractionView, type PendingQuestionAnswerItemView } from './chat-host.ts';
export interface ArchWebViewInjected {
    readonly wire: BoardClient;
    readonly sendToSession?: (sessionId: string, prompt: string, submit?: boolean) => Promise<boolean>;
    readonly sendDirectToSession?: (sessionId: string, prompt: string) => Promise<boolean>;
    readonly stopSession?: (sessionId: string) => Promise<boolean>;
    readonly chatHost?: ArchChatHost;
}
export interface ArchChatHost {
    readonly getBinding: (sessionId: string) => SessionBinding | undefined;
    readonly probeConversation: () => ChatConversationCapability | null;
    readonly pendingInteractions?: {
        readonly getSnapshot: () => ReadonlyMap<string, PendingInteractionView>;
        readonly subscribe: (listener: () => void) => () => void;
    } | undefined;
    readonly submitQuestionAnswer: (sessionId: string, key: string, answers: readonly PendingQuestionAnswerItemView[]) => Promise<void>;
    readonly submitApprovalDecision: (sessionId: string, key: string, decision: PendingApprovalDecisionView) => Promise<void>;
    readonly revealMainChat: (sessionId: string) => Promise<{
        readonly ok: boolean;
        readonly error?: string;
    }>;
    readonly feedbackAvailable: () => boolean;
    readonly openFeedback: (sessionId: string) => Promise<boolean>;
}
export type ArchWebViewProps = PropsRuntime<'sidebar.right.pane.tab'> & PropsRenderFactories & PropsLocale<'archModel'> & InjectFace<ArchWebViewInjected>;
export declare function ArchWebView(props: ArchWebViewProps): ReactNode;
//# sourceMappingURL=ArchWebView.d.ts.map
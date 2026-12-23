/**
 * SessionBridge: the single outbound path for evolution requests, proposal
 * feedback, human-annotation summaries and approval/handoff prompts. A send
 * failure falls back to clipboard copy and a notice without changing candidate,
 * annotation or diagram state.
 * @module dsh-harness-arch-model-bundle/ui/SessionBridge
 */
import { type SessionPromptSender } from './BoardClient.ts';
export type { SessionPromptSender };
export declare class SessionBridge {
    private readonly sendToSession;
    private readonly sessionId;
    private readonly showNotice;
    private readonly copiedNotice;
    constructor(sendToSession: SessionPromptSender | undefined, sessionId: string, showNotice: (message: string) => void, copiedNotice: string);
    send(prompt: string, sentNotice: string): Promise<void>;
}
//# sourceMappingURL=SessionBridge.d.ts.map
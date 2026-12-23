/**
 * SessionBridge: the single outbound path for evolution requests, proposal
 * feedback, human-annotation summaries and approval/handoff prompts. A send
 * failure falls back to clipboard copy and a notice without changing candidate,
 * annotation or diagram state.
 * @module dsh-harness-arch-model-bundle/ui/SessionBridge
 */
import { sendSessionPromptWithFallback } from "./BoardClient.js";
export class SessionBridge {
    sendToSession;
    sessionId;
    showNotice;
    copiedNotice;
    constructor(sendToSession, sessionId, showNotice, copiedNotice) {
        this.sendToSession = sendToSession;
        this.sessionId = sessionId;
        this.showNotice = showNotice;
        this.copiedNotice = copiedNotice;
    }
    async send(prompt, sentNotice) {
        await sendSessionPromptWithFallback(this.sendToSession, this.sessionId, prompt, this.showNotice, sentNotice, this.copiedNotice);
    }
}
//# sourceMappingURL=SessionBridge.js.map
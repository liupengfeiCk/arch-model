/**
 * SessionBridge: the single outbound path for evolution requests, proposal
 * feedback, human-annotation summaries and approval/handoff prompts. A send
 * failure falls back to clipboard copy and a notice without changing candidate,
 * annotation or diagram state.
 * @module dsh-harness-arch-model-bundle/ui/SessionBridge
 */

import { sendSessionPromptWithFallback, type SessionPromptSender } from './BoardClient.ts'

export type { SessionPromptSender }

export class SessionBridge {
  constructor(
    private readonly sendToSession: SessionPromptSender | undefined,
    private readonly sessionId: string,
    private readonly showNotice: (message: string) => void,
    private readonly copiedNotice: string,
  ) {}

  async send(prompt: string, sentNotice: string): Promise<void> {
    await sendSessionPromptWithFallback(
      this.sendToSession,
      this.sessionId,
      prompt,
      this.showNotice,
      sentNotice,
      this.copiedNotice,
    )
  }
}

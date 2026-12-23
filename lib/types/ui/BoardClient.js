/**
 * BoardClient: UI-facing owner of tree/diagram queries, annotation/proposal
 * mutations and the live change subscription. It only consumes server-provided
 * proposal/candidate markers and never writes diagram source directly.
 * @module dsh-harness-arch-model-bundle/ui/BoardClient
 */
import { createArchModelWireClient, } from "./wire-client.js";
/**
 * Unified session-send interaction rule: deliver through the injected sender,
 * otherwise copy the prompt to the clipboard and keep board state unchanged.
 */
export async function sendSessionPromptWithFallback(sendToSession, sessionId, prompt, showNotice, sentNotice, copiedNotice) {
    let delivered = false;
    if (sendToSession !== undefined) {
        try {
            delivered = await sendToSession(sessionId, prompt, true);
        }
        catch {
            delivered = false;
        }
    }
    if (delivered) {
        showNotice(sentNotice);
        return;
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
        try {
            await navigator.clipboard.writeText(prompt);
        }
        catch {
            // Ignore clipboard denial.
        }
    }
    showNotice(copiedNotice);
}
/**
 * Archive is only valid for an approved proposal with zero remaining
 * convergence differences; every other end/discard intent stays a discard.
 */
export function proposalEndAction(proposal) {
    if (proposal === null || proposal.status !== 'approved')
        return 'discard';
    const remaining = proposal.modifiedDiagrams.length
        + proposal.addedDiagrams.length
        + proposal.deletedDiagrams.length;
    return remaining === 0 ? 'archive' : 'discard';
}
export class BoardClient {
    impl;
    constructor(rpc) {
        this.impl = createArchModelWireClient(rpc);
    }
    async runAction(request, failureKey, options) {
        try {
            const res = await request();
            if (!res.ok || res.value === undefined) {
                options.context.showNotice(`${options.context.translate(failureKey)}${res.error?.message ?? 'Unknown error'}`);
                return false;
            }
            await options.onSuccess?.(res.value);
            await options.refreshTree?.(res.value);
            return true;
        }
        catch (err) {
            options.context.showNotice(`${options.context.translate(failureKey)}${err instanceof Error ? err.message : String(err)}`);
            return false;
        }
        finally {
            options.onSettled?.();
        }
    }
    async runAnnotationAction(target, mutation, options) {
        return await this.runAction(() => this.mutateAnnotation(target, mutation, options.signal), 'review.saveError', options);
    }
    async runSetEdgeVerdictAction(target, proposalId, edgeId, verdict, options) {
        return await this.runAction(() => this.setEdgeVerdict(target, proposalId, edgeId, verdict, options.signal), 'evolve.actionError', options);
    }
    async runApproveProposalAction(target, proposalId, options) {
        return await this.runAction(() => this.approveProposal(target, proposalId, options.signal), 'evolve.actionError', options);
    }
    async runDiscardProposalAction(target, proposalId, options) {
        return await this.runAction(() => this.discardProposal(target, proposalId, options.signal), 'evolve.actionError', options);
    }
    getTree(target, signal, proposalId) {
        return this.impl.getTree(target, signal, proposalId);
    }
    getDiagram(target, path, signal, proposalId) {
        return this.impl.getDiagram(target, path, signal, proposalId);
    }
    mutateAnnotation(target, mutation, signal) {
        return this.impl.mutateAnnotation(target, mutation, signal);
    }
    addAnnotation(target, path, input, signal, proposalId) {
        return this.impl.addAnnotation(target, path, input, signal, proposalId);
    }
    replyAnnotation(target, path, id, input, signal, proposalId) {
        return this.impl.replyAnnotation(target, path, id, input, signal, proposalId);
    }
    setAnnotationStatus(target, path, id, status, signal, proposalId) {
        return this.impl.setAnnotationStatus(target, path, id, status, signal, proposalId);
    }
    deleteAnnotation(target, path, id, signal, proposalId) {
        return this.impl.deleteAnnotation(target, path, id, signal, proposalId);
    }
    clearResolvedAnnotations(target, path, signal, proposalId) {
        return this.impl.clearResolvedAnnotations(target, path, signal, proposalId);
    }
    setEdgeVerdict(target, proposalId, edgeId, verdict, signal) {
        return this.impl.setEdgeVerdict(target, proposalId, edgeId, verdict, signal);
    }
    approveProposal(target, proposalId, signal) {
        return this.impl.approveProposal(target, proposalId, signal);
    }
    discardProposal(target, proposalId, signal) {
        return this.impl.discardProposal(target, proposalId, signal);
    }
    getVoiceStatus(signal) {
        return this.impl.getVoiceStatus
            ? this.impl.getVoiceStatus(signal)
            : Promise.resolve({
                ok: true,
                value: {
                    hostSpeechAvailable: false,
                    hostSpeechProviders: [],
                    customAsrConfigured: false,
                    defaultCustomModel: 'whisper-1',
                },
            });
    }
    transcribeAudio(request, signal) {
        return this.impl.transcribeAudio
            ? this.impl.transcribeAudio(request, signal)
            : Promise.resolve({
                ok: false,
                error: { code: 'voice-unconfigured', message: 'Voice transport unavailable.' },
            });
    }
    subscribeChanges(target, callbacks, proposalId) {
        return this.impl.subscribeChanges(target, callbacks, proposalId);
    }
}
//# sourceMappingURL=BoardClient.js.map
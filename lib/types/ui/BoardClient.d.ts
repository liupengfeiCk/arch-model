/**
 * BoardClient: UI-facing owner of tree/diagram queries, annotation/proposal
 * mutations and the live change subscription. It only consumes server-provided
 * proposal/candidate markers and never writes diagram source directly.
 * @module dsh-harness-arch-model-bundle/ui/BoardClient
 */
import type { ClientConnectionRpc } from '@deepseek-ai/dsh-client-connection/client';
import { type AnnotationMutation, type ArchModelSubscription, type ArchModelWireClient, type ArchTarget, type ArchWireResult } from './wire-client.ts';
import type { AddAnnotationRequest, ArchAnnotationStatus, ArchEdgeVerdict, ArchProposalApproveResult, ArchProposalSummary, ArchTree, Diagram, LiveFramePayload, ReplyAnnotationRequest, VoiceStatus, VoiceTranscribeRequest, VoiceTranscribeResult } from './types.ts';
import type { ArchModelLocaleKey } from './locales.ts';
export interface BoardInteractionContext {
    readonly translate: (key: ArchModelLocaleKey) => string;
    readonly showNotice: (message: string) => void;
}
export interface BoardActionOptions<T> {
    readonly context: BoardInteractionContext;
    readonly signal?: AbortSignal | undefined;
    readonly onSuccess?: ((value: T) => void | Promise<void>) | undefined;
    readonly refreshTree?: ((value: T) => void | Promise<void>) | undefined;
    readonly onSettled?: (() => void) | undefined;
}
export type SessionPromptSender = (sessionId: string, prompt: string, submit?: boolean) => Promise<boolean>;
/**
 * Unified session-send interaction rule: deliver through the injected sender,
 * otherwise copy the prompt to the clipboard and keep board state unchanged.
 */
export declare function sendSessionPromptWithFallback(sendToSession: SessionPromptSender | undefined, sessionId: string, prompt: string, showNotice: (message: string) => void, sentNotice: string, copiedNotice: string): Promise<void>;
/**
 * Archive is only valid for an approved proposal with zero remaining
 * convergence differences; every other end/discard intent stays a discard.
 */
export declare function proposalEndAction(proposal: ArchProposalSummary | null): 'archive' | 'discard';
export declare class BoardClient implements ArchModelWireClient {
    private readonly impl;
    constructor(rpc: ClientConnectionRpc);
    private runAction;
    runAnnotationAction(target: ArchTarget, mutation: AnnotationMutation, options: BoardActionOptions<Diagram>): Promise<boolean>;
    runSetEdgeVerdictAction(target: ArchTarget, proposalId: string, edgeId: string, verdict: ArchEdgeVerdict, options: BoardActionOptions<ArchProposalSummary>): Promise<boolean>;
    runApproveProposalAction(target: ArchTarget, proposalId: string, options: BoardActionOptions<ArchProposalApproveResult>): Promise<boolean>;
    runDiscardProposalAction(target: ArchTarget, proposalId: string | undefined, options: BoardActionOptions<{
        readonly discarded: boolean;
    }>): Promise<boolean>;
    getTree(target: ArchTarget, signal?: AbortSignal, proposalId?: string): Promise<ArchWireResult<ArchTree>>;
    getDiagram(target: ArchTarget, path: string, signal?: AbortSignal, proposalId?: string): Promise<ArchWireResult<Diagram>>;
    mutateAnnotation(target: ArchTarget, mutation: AnnotationMutation, signal?: AbortSignal): Promise<ArchWireResult<Diagram>>;
    addAnnotation(target: ArchTarget, path: string, input: AddAnnotationRequest, signal?: AbortSignal, proposalId?: string): Promise<ArchWireResult<Diagram>>;
    replyAnnotation(target: ArchTarget, path: string, id: string, input: ReplyAnnotationRequest, signal?: AbortSignal, proposalId?: string): Promise<ArchWireResult<Diagram>>;
    setAnnotationStatus(target: ArchTarget, path: string, id: string, status: ArchAnnotationStatus, signal?: AbortSignal, proposalId?: string): Promise<ArchWireResult<Diagram>>;
    deleteAnnotation(target: ArchTarget, path: string, id: string, signal?: AbortSignal, proposalId?: string): Promise<ArchWireResult<Diagram>>;
    clearResolvedAnnotations(target: ArchTarget, path: string, signal?: AbortSignal, proposalId?: string): Promise<ArchWireResult<Diagram>>;
    setEdgeVerdict(target: ArchTarget, proposalId: string, edgeId: string, verdict: ArchEdgeVerdict, signal?: AbortSignal): Promise<ArchWireResult<ArchProposalSummary>>;
    approveProposal(target: ArchTarget, proposalId: string, signal?: AbortSignal): Promise<ArchWireResult<ArchProposalApproveResult>>;
    discardProposal(target: ArchTarget, proposalId?: string, signal?: AbortSignal): Promise<ArchWireResult<{
        readonly discarded: boolean;
    }>>;
    getVoiceStatus(signal?: AbortSignal): Promise<ArchWireResult<VoiceStatus>>;
    transcribeAudio(request: VoiceTranscribeRequest, signal?: AbortSignal): Promise<ArchWireResult<VoiceTranscribeResult>>;
    subscribeChanges(target: ArchTarget, callbacks: {
        readonly onTree?: (tree: ArchTree) => void;
        readonly onFrame?: (frame: LiveFramePayload) => void;
        readonly onError?: (message: string) => void;
        readonly onStatus?: (connected: boolean) => void;
    }, proposalId?: string | null): ArchModelSubscription;
}
//# sourceMappingURL=BoardClient.d.ts.map
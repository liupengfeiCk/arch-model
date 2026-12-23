/**
 * Browser transport for `ArchModelWire`:
 *   - RPC calls (`getTree`, `getDiagram`, annotation & reply mutations) over `/arch-model`
 *   - Live SSE change subscription over `/api/arch-model/events`
 * @module dsh-harness-arch-model-bundle/ui/wire-client
 */
import type { ClientConnectionRpc } from '@deepseek-ai/dsh-client-connection/client';
import type { AddAnnotationRequest, ArchAnnotationStatus, ArchEdgeVerdict, ArchProposalApproveResult, ArchProposalSummary, ArchTree, Diagram, LiveFramePayload, ReplyAnnotationRequest, VoiceStatus, VoiceTranscribeRequest, VoiceTranscribeResult } from './types.ts';
export type { LiveFramePayload } from './types.ts';
export { LiveFrameContractError, parseLiveFramePayload } from '../dto/stream.ts';
export declare const ARCH_MODEL_CHANNEL = "/arch-model";
export declare const ARCH_MODEL_EVENTS_URL = "/api/arch-model/events";
export interface ArchTarget {
    readonly sessionId?: string;
    readonly workspaceRoot?: string;
}
export interface ArchWireResult<T> {
    readonly ok: boolean;
    readonly value?: T;
    readonly error?: {
        readonly code: string;
        readonly message: string;
    };
}
export type AnnotationMutation = {
    readonly operation: 'add';
    readonly path: string;
    readonly input: AddAnnotationRequest;
    readonly proposalId?: string;
} | {
    readonly operation: 'reply';
    readonly path: string;
    readonly id: string;
    readonly input: ReplyAnnotationRequest;
    readonly proposalId?: string;
} | {
    readonly operation: 'set-status';
    readonly path: string;
    readonly id: string;
    readonly status: ArchAnnotationStatus;
    readonly proposalId?: string;
} | {
    readonly operation: 'delete';
    readonly path: string;
    readonly id: string;
    readonly proposalId?: string;
} | {
    readonly operation: 'clear-resolved';
    readonly path: string;
    readonly proposalId?: string;
};
export interface ArchModelWireClient {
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
    getVoiceStatus?(signal?: AbortSignal): Promise<ArchWireResult<VoiceStatus>>;
    transcribeAudio?(request: VoiceTranscribeRequest, signal?: AbortSignal): Promise<ArchWireResult<VoiceTranscribeResult>>;
    subscribeChanges(target: ArchTarget, callbacks: {
        readonly onTree?: (tree: ArchTree) => void;
        readonly onFrame?: (frame: LiveFramePayload) => void;
        readonly onError?: (message: string) => void;
        readonly onStatus?: (connected: boolean) => void;
    }, proposalId?: string | null): ArchModelSubscription;
}
/** Callable unsubscribe handle that can rebind selection without closing the view. */
export type ArchModelSubscription = (() => void) & {
    readonly rebind: (proposalId?: string | null) => void;
};
export declare function createArchModelWireClient(rpc: ClientConnectionRpc): ArchModelWireClient;
//# sourceMappingURL=wire-client.d.ts.map
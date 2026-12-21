/**
 * Browser transport for `ArchModelWire`:
 *   - RPC calls (`getTree`, `getDiagram`, annotation & reply mutations) over `/arch-model`
 *   - Live SSE change subscription over `/api/arch-model/events`
 * @module dsh-harness-arch-model-bundle/ui/wire-client
 */
import type { ClientConnectionRpc } from '@deepseek-ai/dsh-client-connection/client';
import type { AddAnnotationRequest, ArchAnnotationStatus, ArchTree, Diagram, ReplyAnnotationRequest } from './types.ts';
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
} | {
    readonly operation: 'reply';
    readonly path: string;
    readonly id: string;
    readonly input: ReplyAnnotationRequest;
} | {
    readonly operation: 'set-status';
    readonly path: string;
    readonly id: string;
    readonly status: ArchAnnotationStatus;
} | {
    readonly operation: 'delete';
    readonly path: string;
    readonly id: string;
} | {
    readonly operation: 'clear-resolved';
    readonly path: string;
};
export interface ArchModelWireClient {
    getTree(target: ArchTarget, signal?: AbortSignal): Promise<ArchWireResult<ArchTree>>;
    getDiagram(target: ArchTarget, path: string, signal?: AbortSignal): Promise<ArchWireResult<Diagram>>;
    mutateAnnotation(target: ArchTarget, mutation: AnnotationMutation, signal?: AbortSignal): Promise<ArchWireResult<Diagram>>;
    addAnnotation(target: ArchTarget, path: string, input: AddAnnotationRequest, signal?: AbortSignal): Promise<ArchWireResult<Diagram>>;
    replyAnnotation(target: ArchTarget, path: string, id: string, input: ReplyAnnotationRequest, signal?: AbortSignal): Promise<ArchWireResult<Diagram>>;
    setAnnotationStatus(target: ArchTarget, path: string, id: string, status: ArchAnnotationStatus, signal?: AbortSignal): Promise<ArchWireResult<Diagram>>;
    deleteAnnotation(target: ArchTarget, path: string, id: string, signal?: AbortSignal): Promise<ArchWireResult<Diagram>>;
    clearResolvedAnnotations(target: ArchTarget, path: string, signal?: AbortSignal): Promise<ArchWireResult<Diagram>>;
    subscribeChanges(target: ArchTarget, callbacks: {
        readonly onTree: (tree: ArchTree) => void;
        readonly onError?: (message: string) => void;
        readonly onStatus?: (connected: boolean) => void;
    }): () => void;
}
export declare function createArchModelWireClient(rpc: ClientConnectionRpc): ArchModelWireClient;
//# sourceMappingURL=wire-client.d.ts.map
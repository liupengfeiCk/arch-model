/**
 * Protocol request boundary for arch-model RPC.
 *
 * Owns endpoint lookup, request payload validation, dispatch by operation type,
 * and the single mapping from domain failures to boundary error responses.
 * It does not resolve workspace roots, read/write diagrams, or approve proposals;
 * those semantics belong to the downstream operation modules.
 *
 * @module dsh-harness-arch-model-bundle/request-boundary
 */
import type { ConnectionRpcResult as RpcResult } from '@deepseek-ai/dsh-client-connection';
import type { AddAnnotationInput, ArchAnnotationStatus, ReplyAnnotationInput, ReviewWriteOperations } from './review-ledger.ts';
import { type ArchEdgeVerdict, type ArchProposalApproveResult, type ArchProposalSummary, type ArchTree, type Diagram } from './types.ts';
import type { WorkspaceTarget } from './workspace-store.ts';
import type { ViewQueryOperations } from './view-query.ts';
export type BoundaryErrorCode = 'bad-request' | 'no-workspace' | 'invalid-path' | 'ambiguous' | 'not-found' | 'read-failed';
export interface BoundaryFailure {
    readonly code: BoundaryErrorCode;
    readonly message: string;
    readonly details: Readonly<Record<string, unknown>>;
}
export interface RequestOperations {
    getTree(target: WorkspaceTarget, proposalId?: string, signal?: AbortSignal): Promise<ArchTree>;
    readDiagram(target: WorkspaceTarget, relativePath: string, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
    addAnnotation(target: WorkspaceTarget, relativePath: string, input: AddAnnotationInput, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
    replyAnnotation(target: WorkspaceTarget, relativePath: string, annotationId: string, input: ReplyAnnotationInput, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
    setAnnotationStatus(target: WorkspaceTarget, relativePath: string, annotationId: string, status: ArchAnnotationStatus, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
    deleteAnnotation(target: WorkspaceTarget, relativePath: string, annotationId: string, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
    clearResolvedAnnotations(target: WorkspaceTarget, relativePath: string, proposalId?: string, signal?: AbortSignal): Promise<Diagram>;
    setEdgeVerdict(target: WorkspaceTarget, proposalId: string, edgeId: string, verdict: ArchEdgeVerdict, signal?: AbortSignal): Promise<ArchProposalSummary>;
    approveProposal(target: WorkspaceTarget, proposalId: string, signal?: AbortSignal): Promise<ArchProposalApproveResult>;
    discardProposal(target: WorkspaceTarget, proposalId?: string, signal?: AbortSignal): Promise<void>;
}
/** Narrow proposal lifecycle face dispatched directly by the request boundary. */
export interface ProposalLifecycleOperations {
    setEdgeVerdict(target: WorkspaceTarget, proposalId: string, edgeId: string, verdict: ArchEdgeVerdict, signal?: AbortSignal): Promise<ArchProposalSummary>;
    approveProposal(target: WorkspaceTarget, proposalId: string, signal?: AbortSignal): Promise<ArchProposalApproveResult>;
    discardProposal(target: WorkspaceTarget, proposalId?: string, signal?: AbortSignal): Promise<void>;
}
/**
 * Single RPC request boundary: endpoint/payload guard, operation dispatch, and
 * unified boundary failure mapping. Workspace/root resolution stays downstream.
 */
export declare class RequestBoundary {
    private readonly operations;
    private readonly query?;
    private readonly review?;
    private readonly proposal?;
    constructor(operations: RequestOperations, query?: ViewQueryOperations | undefined, review?: ReviewWriteOperations | undefined, proposal?: ProposalLifecycleOperations | undefined);
    dispatch(endpoint: string, payload: unknown, signal?: AbortSignal): Promise<RpcResult<unknown>>;
}
//# sourceMappingURL=request-boundary.d.ts.map
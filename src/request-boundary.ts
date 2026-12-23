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

import type { ConnectionRpcResult as RpcResult } from '@deepseek-ai/dsh-client-connection'
import type {
  AddAnnotationInput,
  ArchAnnotationStatus,
  ReplyAnnotationInput,
  ReviewWriteOperations,
} from './review-ledger.ts'
import {
  ArchAmbiguityError,
  ArchNoWorkspaceError,
  ArchNotFoundError,
  ArchPathError,
  type ArchEdgeVerdict,
  type ArchProposalApproveResult,
  type ArchProposalSummary,
  type ArchTree,
  type Diagram,
} from './types.ts'
import type { WorkspaceTarget } from './workspace-store.ts'
import type { ViewQueryOperations } from './view-query.ts'
import {
  addAnnotationPayloadSchema,
  approveProposalPayloadSchema,
  clearResolvedAnnotationsPayloadSchema,
  deleteAnnotationPayloadSchema,
  discardProposalPayloadSchema,
  getDiagramPayloadSchema,
  getTreePayloadSchema,
  replyAnnotationPayloadSchema,
  setAnnotationStatusPayloadSchema,
  setEdgeVerdictPayloadSchema,
  type AddAnnotationPayload,
  type ApproveProposalPayload,
  type ClearResolvedAnnotationsPayload,
  type DeleteAnnotationPayload,
  type DiscardProposalPayload,
  type GetDiagramPayload,
  type GetTreePayload,
  type ReplyAnnotationPayload,
  type SetAnnotationStatusPayload,
  type SetEdgeVerdictPayload,
} from './wire/schema.ts'

export type BoundaryErrorCode =
  | 'bad-request'
  | 'no-workspace'
  | 'invalid-path'
  | 'ambiguous'
  | 'not-found'
  | 'read-failed'

export interface BoundaryFailure {
  readonly code: BoundaryErrorCode
  readonly message: string
  readonly details: Readonly<Record<string, unknown>>
}

export interface RequestOperations {
  getTree(target: WorkspaceTarget, proposalId?: string, signal?: AbortSignal): Promise<ArchTree>
  readDiagram(
    target: WorkspaceTarget,
    relativePath: string,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram>
  addAnnotation(
    target: WorkspaceTarget,
    relativePath: string,
    input: AddAnnotationInput,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram>
  replyAnnotation(
    target: WorkspaceTarget,
    relativePath: string,
    annotationId: string,
    input: ReplyAnnotationInput,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram>
  setAnnotationStatus(
    target: WorkspaceTarget,
    relativePath: string,
    annotationId: string,
    status: ArchAnnotationStatus,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram>
  deleteAnnotation(
    target: WorkspaceTarget,
    relativePath: string,
    annotationId: string,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram>
  clearResolvedAnnotations(
    target: WorkspaceTarget,
    relativePath: string,
    proposalId?: string,
    signal?: AbortSignal,
  ): Promise<Diagram>
  setEdgeVerdict(
    target: WorkspaceTarget,
    proposalId: string,
    edgeId: string,
    verdict: ArchEdgeVerdict,
    signal?: AbortSignal,
  ): Promise<ArchProposalSummary>
  approveProposal(
    target: WorkspaceTarget,
    proposalId: string,
    signal?: AbortSignal,
  ): Promise<ArchProposalApproveResult>
  discardProposal(target: WorkspaceTarget, proposalId?: string, signal?: AbortSignal): Promise<void>
}

/** Narrow proposal lifecycle face dispatched directly by the request boundary. */
export interface ProposalLifecycleOperations {
  setEdgeVerdict(
    target: WorkspaceTarget,
    proposalId: string,
    edgeId: string,
    verdict: ArchEdgeVerdict,
    signal?: AbortSignal,
  ): Promise<ArchProposalSummary>
  approveProposal(
    target: WorkspaceTarget,
    proposalId: string,
    signal?: AbortSignal,
  ): Promise<ArchProposalApproveResult>
  discardProposal(target: WorkspaceTarget, proposalId?: string, signal?: AbortSignal): Promise<void>
}

type PayloadSchema<TData extends WorkspaceTarget> = {
  safeParse(payload: unknown):
    | { readonly success: true; readonly data: TData }
    | {
      readonly success: false
      readonly error: { readonly issues: readonly { readonly message: string }[] }
    }
}

type UnexpectedFailureMode = 'bad-request' | 'read-failed'

interface RpcEndpointSpec {
  readonly schema: PayloadSchema<WorkspaceTarget>
  readonly unexpectedFailure: UnexpectedFailureMode
  readonly execute: (
    operations: RequestOperations,
    data: WorkspaceTarget,
    signal?: AbortSignal,
    query?: ViewQueryOperations,
    review?: ReviewWriteOperations,
    proposal?: ProposalLifecycleOperations,
  ) => Promise<unknown>
}

function defineEndpoint<TData extends WorkspaceTarget>(
  schema: PayloadSchema<TData>,
  unexpectedFailure: UnexpectedFailureMode,
  execute: (
    operations: RequestOperations,
    data: TData,
    signal?: AbortSignal,
    query?: ViewQueryOperations,
    review?: ReviewWriteOperations,
    proposal?: ProposalLifecycleOperations,
  ) => Promise<unknown>,
): RpcEndpointSpec {
  return {
    schema: schema as PayloadSchema<WorkspaceTarget>,
    unexpectedFailure,
    execute: async (operations, data, signal, query, review, proposal) =>
      await execute(operations, data as TData, signal, query, review, proposal),
  }
}

function targetOf(data: WorkspaceTarget): WorkspaceTarget {
  return {
    ...(data.sessionId !== undefined ? { sessionId: data.sessionId } : {}),
    ...(data.workspaceRoot !== undefined ? { workspaceRoot: data.workspaceRoot } : {}),
  }
}

const RPC_ENDPOINTS: ReadonlyMap<string, RpcEndpointSpec> = new Map<string, RpcEndpointSpec>([
  ['getTree', defineEndpoint(
    getTreePayloadSchema as PayloadSchema<GetTreePayload>,
    'read-failed',
    async (operations, data, signal, query) =>
      await (query ?? operations).getTree(targetOf(data), data.proposalId, signal),
  )],
  ['getDiagram', defineEndpoint(
    getDiagramPayloadSchema as PayloadSchema<GetDiagramPayload>,
    'read-failed',
    async (operations, data, signal, query) =>
      await (query ?? operations).readDiagram(targetOf(data), data.path, data.proposalId, signal),
  )],
  ['addAnnotation', defineEndpoint(
    addAnnotationPayloadSchema as PayloadSchema<AddAnnotationPayload>,
    'bad-request',
    async (operations, data, signal, _query, review) => await (review ?? operations).addAnnotation(
      targetOf(data),
      data.path,
      {
        ...(data.author !== undefined ? { author: data.author } : {}),
        kind: data.kind,
        targets: data.targets,
        message: data.message,
      },
      data.proposalId,
      signal,
    ),
  )],
  ['replyAnnotation', defineEndpoint(
    replyAnnotationPayloadSchema as PayloadSchema<ReplyAnnotationPayload>,
    'bad-request',
    async (operations, data, signal, _query, review) => await (review ?? operations).replyAnnotation(
      targetOf(data),
      data.path,
      data.id,
      {
        ...(data.author !== undefined ? { author: data.author } : {}),
        message: data.message,
      },
      data.proposalId,
      signal,
    ),
  )],
  ['setAnnotationStatus', defineEndpoint(
    setAnnotationStatusPayloadSchema as PayloadSchema<SetAnnotationStatusPayload>,
    'read-failed',
    async (operations, data, signal, _query, review) => await (review ?? operations).setAnnotationStatus(
      targetOf(data),
      data.path,
      data.id,
      data.status,
      data.proposalId,
      signal,
    ),
  )],
  ['deleteAnnotation', defineEndpoint(
    deleteAnnotationPayloadSchema as PayloadSchema<DeleteAnnotationPayload>,
    'read-failed',
    async (operations, data, signal, _query, review) => await (review ?? operations).deleteAnnotation(
      targetOf(data),
      data.path,
      data.id,
      data.proposalId,
      signal,
    ),
  )],
  ['clearResolvedAnnotations', defineEndpoint(
    clearResolvedAnnotationsPayloadSchema as PayloadSchema<ClearResolvedAnnotationsPayload>,
    'read-failed',
    async (operations, data, signal, _query, review) => await (review ?? operations).clearResolvedAnnotations(
      targetOf(data),
      data.path,
      data.proposalId,
      signal,
    ),
  )],
  ['setEdgeVerdict', defineEndpoint(
    setEdgeVerdictPayloadSchema as PayloadSchema<SetEdgeVerdictPayload>,
    'bad-request',
    async (operations, data, signal, _query, _review, proposal) => await (proposal ?? operations).setEdgeVerdict(
      targetOf(data),
      data.proposalId,
      data.edgeId,
      data.verdict,
      signal,
    ),
  )],
  ['approveProposal', defineEndpoint(
    approveProposalPayloadSchema as PayloadSchema<ApproveProposalPayload>,
    'read-failed',
    async (operations, data, signal, _query, _review, proposal) => await (proposal ?? operations).approveProposal(
      targetOf(data),
      data.proposalId,
      signal,
    ),
  )],
  ['discardProposal', defineEndpoint(
    discardProposalPayloadSchema as PayloadSchema<DiscardProposalPayload>,
    'read-failed',
    async (operations, data, signal, _query, _review, proposal) => {
      await (proposal ?? operations).discardProposal(targetOf(data), data.proposalId, signal)
      return { discarded: true }
    },
  )],
])

function ok<T>(value: T): RpcResult<T> {
  return { ok: true, value }
}

function fail<T>(
  code: BoundaryErrorCode,
  message: string,
  details: Readonly<Record<string, unknown>> = {},
): RpcResult<T> {
  return { ok: false, error: { code, message, details: { ...details } } }
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function isNamedError(err: unknown, Ctor: new (...args: never[]) => Error, name: string): err is Error {
  return err instanceof Ctor || (err instanceof Error && err.name === name)
}

function mapBoundaryFailure(err: unknown, unexpectedFailure: UnexpectedFailureMode): RpcResult<unknown> {
  if (isNamedError(err, ArchPathError, 'ArchPathError')) return fail('invalid-path', err.message)
  if (isNamedError(err, ArchNotFoundError, 'ArchNotFoundError')) return fail('not-found', err.message)
  if (isNamedError(err, ArchAmbiguityError, 'ArchAmbiguityError')) {
    const candidates = (err as ArchAmbiguityError).candidates
    return fail('ambiguous', err.message, candidates !== undefined ? { candidates } : {})
  }
  if (isNamedError(err, ArchNoWorkspaceError, 'ArchNoWorkspaceError')) {
    return fail('no-workspace', err.message)
  }
  if (unexpectedFailure === 'bad-request') {
    return fail('bad-request', messageOf(err))
  }
  return fail('read-failed', messageOf(err))
}

/**
 * Single RPC request boundary: endpoint/payload guard, operation dispatch, and
 * unified boundary failure mapping. Workspace/root resolution stays downstream.
 */
export class RequestBoundary {
  constructor(
    private readonly operations: RequestOperations,
    private readonly query?: ViewQueryOperations,
    private readonly review?: ReviewWriteOperations,
    private readonly proposal?: ProposalLifecycleOperations,
  ) {}

  async dispatch(
    endpoint: string,
    payload: unknown,
    signal?: AbortSignal,
  ): Promise<RpcResult<unknown>> {
    const spec = RPC_ENDPOINTS.get(endpoint)
    if (spec === undefined) {
      return fail('not-found', `Unknown arch-model endpoint: ${endpoint}`)
    }
    const parsed = spec.schema.safeParse(payload)
    if (!parsed.success) {
      return fail('bad-request', parsed.error.issues.map(issue => issue.message).join('; '))
    }
    try {
      return ok(await spec.execute(this.operations, parsed.data, signal, this.query, this.review, this.proposal))
    } catch (err) {
      return mapBoundaryFailure(err, spec.unexpectedFailure)
    }
  }
}

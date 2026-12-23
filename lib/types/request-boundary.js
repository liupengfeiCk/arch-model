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
import { ArchAmbiguityError, ArchNoWorkspaceError, ArchNotFoundError, ArchPathError, } from "./types.js";
import { addAnnotationPayloadSchema, approveProposalPayloadSchema, clearResolvedAnnotationsPayloadSchema, deleteAnnotationPayloadSchema, discardProposalPayloadSchema, getDiagramPayloadSchema, getTreePayloadSchema, replyAnnotationPayloadSchema, setAnnotationStatusPayloadSchema, setEdgeVerdictPayloadSchema, } from "./wire/schema.js";
function defineEndpoint(schema, unexpectedFailure, execute) {
    return {
        schema: schema,
        unexpectedFailure,
        execute: async (operations, data, signal, query, review, proposal) => await execute(operations, data, signal, query, review, proposal),
    };
}
function targetOf(data) {
    return {
        ...(data.sessionId !== undefined ? { sessionId: data.sessionId } : {}),
        ...(data.workspaceRoot !== undefined ? { workspaceRoot: data.workspaceRoot } : {}),
    };
}
const RPC_ENDPOINTS = new Map([
    ['getTree', defineEndpoint(getTreePayloadSchema, 'read-failed', async (operations, data, signal, query) => await (query ?? operations).getTree(targetOf(data), data.proposalId, signal))],
    ['getDiagram', defineEndpoint(getDiagramPayloadSchema, 'read-failed', async (operations, data, signal, query) => await (query ?? operations).readDiagram(targetOf(data), data.path, data.proposalId, signal))],
    ['addAnnotation', defineEndpoint(addAnnotationPayloadSchema, 'bad-request', async (operations, data, signal, _query, review) => await (review ?? operations).addAnnotation(targetOf(data), data.path, {
            ...(data.author !== undefined ? { author: data.author } : {}),
            kind: data.kind,
            targets: data.targets,
            message: data.message,
        }, data.proposalId, signal))],
    ['replyAnnotation', defineEndpoint(replyAnnotationPayloadSchema, 'bad-request', async (operations, data, signal, _query, review) => await (review ?? operations).replyAnnotation(targetOf(data), data.path, data.id, {
            ...(data.author !== undefined ? { author: data.author } : {}),
            message: data.message,
        }, data.proposalId, signal))],
    ['setAnnotationStatus', defineEndpoint(setAnnotationStatusPayloadSchema, 'read-failed', async (operations, data, signal, _query, review) => await (review ?? operations).setAnnotationStatus(targetOf(data), data.path, data.id, data.status, data.proposalId, signal))],
    ['deleteAnnotation', defineEndpoint(deleteAnnotationPayloadSchema, 'read-failed', async (operations, data, signal, _query, review) => await (review ?? operations).deleteAnnotation(targetOf(data), data.path, data.id, data.proposalId, signal))],
    ['clearResolvedAnnotations', defineEndpoint(clearResolvedAnnotationsPayloadSchema, 'read-failed', async (operations, data, signal, _query, review) => await (review ?? operations).clearResolvedAnnotations(targetOf(data), data.path, data.proposalId, signal))],
    ['setEdgeVerdict', defineEndpoint(setEdgeVerdictPayloadSchema, 'bad-request', async (operations, data, signal, _query, _review, proposal) => await (proposal ?? operations).setEdgeVerdict(targetOf(data), data.proposalId, data.edgeId, data.verdict, signal))],
    ['approveProposal', defineEndpoint(approveProposalPayloadSchema, 'read-failed', async (operations, data, signal, _query, _review, proposal) => await (proposal ?? operations).approveProposal(targetOf(data), data.proposalId, signal))],
    ['discardProposal', defineEndpoint(discardProposalPayloadSchema, 'read-failed', async (operations, data, signal, _query, _review, proposal) => {
            await (proposal ?? operations).discardProposal(targetOf(data), data.proposalId, signal);
            return { discarded: true };
        })],
]);
function ok(value) {
    return { ok: true, value };
}
function fail(code, message, details = {}) {
    return { ok: false, error: { code, message, details: { ...details } } };
}
function messageOf(err) {
    return err instanceof Error ? err.message : String(err);
}
function isNamedError(err, Ctor, name) {
    return err instanceof Ctor || (err instanceof Error && err.name === name);
}
function mapBoundaryFailure(err, unexpectedFailure) {
    if (isNamedError(err, ArchPathError, 'ArchPathError'))
        return fail('invalid-path', err.message);
    if (isNamedError(err, ArchNotFoundError, 'ArchNotFoundError'))
        return fail('not-found', err.message);
    if (isNamedError(err, ArchAmbiguityError, 'ArchAmbiguityError')) {
        const candidates = err.candidates;
        return fail('ambiguous', err.message, candidates !== undefined ? { candidates } : {});
    }
    if (isNamedError(err, ArchNoWorkspaceError, 'ArchNoWorkspaceError')) {
        return fail('no-workspace', err.message);
    }
    if (unexpectedFailure === 'bad-request') {
        return fail('bad-request', messageOf(err));
    }
    return fail('read-failed', messageOf(err));
}
/**
 * Single RPC request boundary: endpoint/payload guard, operation dispatch, and
 * unified boundary failure mapping. Workspace/root resolution stays downstream.
 */
export class RequestBoundary {
    operations;
    query;
    review;
    proposal;
    constructor(operations, query, review, proposal) {
        this.operations = operations;
        this.query = query;
        this.review = review;
        this.proposal = proposal;
    }
    async dispatch(endpoint, payload, signal) {
        const spec = RPC_ENDPOINTS.get(endpoint);
        if (spec === undefined) {
            return fail('not-found', `Unknown arch-model endpoint: ${endpoint}`);
        }
        const parsed = spec.schema.safeParse(payload);
        if (!parsed.success) {
            return fail('bad-request', parsed.error.issues.map(issue => issue.message).join('; '));
        }
        try {
            return ok(await spec.execute(this.operations, parsed.data, signal, this.query, this.review, this.proposal));
        }
        catch (err) {
            return mapBoundaryFailure(err, spec.unexpectedFailure);
        }
    }
}
//# sourceMappingURL=request-boundary.js.map
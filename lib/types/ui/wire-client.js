/**
 * Browser transport for `ArchModelWire`:
 *   - RPC calls (`getTree`, `getDiagram`, annotation & reply mutations) over `/arch-model`
 *   - Live SSE change subscription over `/api/arch-model/events`
 * @module dsh-harness-arch-model-bundle/ui/wire-client
 */
import { parseLiveFramePayload } from "../dto/stream.js";
export { LiveFrameContractError, parseLiveFramePayload } from "../dto/stream.js";
export const ARCH_MODEL_CHANNEL = '/arch-model';
export const ARCH_MODEL_EVENTS_URL = '/api/arch-model/events';
function annotationMutationRequest(mutation) {
    const proposalPart = mutation.proposalId !== undefined ? { proposalId: mutation.proposalId } : {};
    switch (mutation.operation) {
        case 'add':
            return {
                endpoint: 'addAnnotation',
                payload: { path: mutation.path, ...mutation.input, ...proposalPart },
            };
        case 'reply':
            return {
                endpoint: 'replyAnnotation',
                payload: { path: mutation.path, id: mutation.id, ...mutation.input, ...proposalPart },
            };
        case 'set-status':
            return {
                endpoint: 'setAnnotationStatus',
                payload: { path: mutation.path, id: mutation.id, status: mutation.status, ...proposalPart },
            };
        case 'delete':
            return {
                endpoint: 'deleteAnnotation',
                payload: { path: mutation.path, id: mutation.id, ...proposalPart },
            };
        case 'clear-resolved':
            return {
                endpoint: 'clearResolvedAnnotations',
                payload: { path: mutation.path, ...proposalPart },
            };
    }
}
export function createArchModelWireClient(rpc) {
    const submitAnnotationMutation = async (target, mutation, signal) => {
        const { endpoint, payload } = annotationMutationRequest(mutation);
        const res = await rpc.call(ARCH_MODEL_CHANNEL, endpoint, { ...target, ...payload }, signal);
        if (!res.ok)
            return { ok: false, error: res.error };
        return { ok: true, value: res.value };
    };
    return {
        async getTree(target, signal, proposalId) {
            const payload = proposalId !== undefined ? { ...target, proposalId } : target;
            const res = await rpc.call(ARCH_MODEL_CHANNEL, 'getTree', payload, signal);
            if (!res.ok)
                return { ok: false, error: res.error };
            return { ok: true, value: res.value };
        },
        async getDiagram(target, path, signal, proposalId) {
            const payload = proposalId !== undefined ? { ...target, path, proposalId } : { ...target, path };
            const res = await rpc.call(ARCH_MODEL_CHANNEL, 'getDiagram', payload, signal);
            if (!res.ok)
                return { ok: false, error: res.error };
            return { ok: true, value: res.value };
        },
        async mutateAnnotation(target, mutation, signal) {
            return await submitAnnotationMutation(target, mutation, signal);
        },
        async addAnnotation(target, path, input, signal, proposalId) {
            return await submitAnnotationMutation(target, { operation: 'add', path, input, ...(proposalId !== undefined ? { proposalId } : {}) }, signal);
        },
        async replyAnnotation(target, path, id, input, signal, proposalId) {
            return await submitAnnotationMutation(target, { operation: 'reply', path, id, input, ...(proposalId !== undefined ? { proposalId } : {}) }, signal);
        },
        async setAnnotationStatus(target, path, id, status, signal, proposalId) {
            return await submitAnnotationMutation(target, { operation: 'set-status', path, id, status, ...(proposalId !== undefined ? { proposalId } : {}) }, signal);
        },
        async deleteAnnotation(target, path, id, signal, proposalId) {
            return await submitAnnotationMutation(target, { operation: 'delete', path, id, ...(proposalId !== undefined ? { proposalId } : {}) }, signal);
        },
        async clearResolvedAnnotations(target, path, signal, proposalId) {
            return await submitAnnotationMutation(target, { operation: 'clear-resolved', path, ...(proposalId !== undefined ? { proposalId } : {}) }, signal);
        },
        async setEdgeVerdict(target, proposalId, edgeId, verdict, signal) {
            const res = await rpc.call(ARCH_MODEL_CHANNEL, 'setEdgeVerdict', { ...target, proposalId, edgeId, verdict }, signal);
            if (!res.ok)
                return { ok: false, error: res.error };
            return { ok: true, value: res.value };
        },
        async approveProposal(target, proposalId, signal) {
            const res = await rpc.call(ARCH_MODEL_CHANNEL, 'approveProposal', { ...target, proposalId }, signal);
            if (!res.ok)
                return { ok: false, error: res.error };
            return { ok: true, value: res.value };
        },
        async discardProposal(target, proposalId, signal) {
            const payload = proposalId !== undefined ? { ...target, proposalId } : target;
            const res = await rpc.call(ARCH_MODEL_CHANNEL, 'discardProposal', payload, signal);
            if (!res.ok)
                return { ok: false, error: res.error };
            return { ok: true, value: res.value };
        },
        async getVoiceStatus(signal) {
            const res = await rpc.call(ARCH_MODEL_CHANNEL, 'getVoiceStatus', {}, signal);
            if (!res.ok)
                return { ok: false, error: res.error };
            return { ok: true, value: res.value };
        },
        async transcribeAudio(request, signal) {
            const res = await rpc.call(ARCH_MODEL_CHANNEL, 'transcribeAudio', request, signal);
            if (!res.ok)
                return { ok: false, error: res.error };
            return { ok: true, value: res.value };
        },
        subscribeChanges(target, callbacks, proposalId) {
            if (typeof EventSource === 'undefined') {
                callbacks.onStatus?.(false);
                const noop = (() => { });
                Object.defineProperty(noop, 'rebind', { value: () => { }, enumerable: false });
                return noop;
            }
            let closed = false;
            let currentProposalId = proposalId ?? undefined;
            let source;
            const buildUrl = (pid) => {
                const params = new URLSearchParams();
                if (target.workspaceRoot !== undefined && target.workspaceRoot.length > 0) {
                    params.set('workspaceRoot', target.workspaceRoot);
                }
                if (target.sessionId !== undefined && target.sessionId.length > 0) {
                    params.set('sessionId', target.sessionId);
                }
                if (pid !== undefined && pid.trim().length > 0) {
                    params.set('proposalId', pid.trim());
                }
                return `${ARCH_MODEL_EVENTS_URL}?${params.toString()}`;
            };
            const openSource = (pid) => {
                if (closed)
                    return;
                const next = new EventSource(buildUrl(pid), { withCredentials: true });
                const handleFrame = (raw) => {
                    if (source !== next || closed)
                        return;
                    const data = raw.data;
                    if (typeof data !== 'string')
                        return;
                    try {
                        const frame = parseLiveFramePayload(JSON.parse(data));
                        callbacks.onFrame?.(frame);
                        switch (frame.type) {
                            case 'ready':
                            case 'changed':
                                callbacks.onTree?.(frame.tree);
                                break;
                            case 'error':
                                callbacks.onError?.(frame.error.message);
                                break;
                            case 'heartbeat':
                                break;
                        }
                    }
                    catch {
                        // Reject malformed/partial frames without falling back to legacy
                        // optional-field parsing or dispatching partial callbacks.
                    }
                };
                next.addEventListener('open', () => {
                    if (source === next && !closed)
                        callbacks.onStatus?.(true);
                });
                next.addEventListener('ready', handleFrame);
                next.addEventListener('changed', handleFrame);
                next.addEventListener('heartbeat', handleFrame);
                // The endpoint uses a custom `error` event for classified error frames;
                // EventSource also fires `error` for transport failures.
                next.addEventListener('error', (raw) => {
                    if (source !== next || closed)
                        return;
                    if (typeof raw.data === 'string') {
                        handleFrame(raw);
                        return;
                    }
                    callbacks.onStatus?.(false);
                });
                source = next;
            };
            const unsubscribe = (() => {
                if (closed)
                    return;
                closed = true;
                source?.close();
                source = undefined;
                callbacks.onStatus?.(false);
            });
            Object.defineProperty(unsubscribe, 'rebind', {
                value: (nextProposalId) => {
                    if (closed)
                        return;
                    const normalized = nextProposalId ?? undefined;
                    if (normalized === currentProposalId)
                        return;
                    currentProposalId = normalized;
                    const previous = source;
                    openSource(currentProposalId);
                    // Open the replacement before releasing the old channel so the
                    // server-side shared watcher reference never drops to zero.
                    previous?.close();
                },
                enumerable: false,
            });
            openSource(currentProposalId);
            return unsubscribe;
        },
    };
}
//# sourceMappingURL=wire-client.js.map
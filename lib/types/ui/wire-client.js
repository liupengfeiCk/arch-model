/**
 * Browser transport for `ArchModelWire`:
 *   - RPC calls (`getTree`, `getDiagram`, annotation & reply mutations) over `/arch-model`
 *   - Live SSE change subscription over `/api/arch-model/events`
 * @module dsh-harness-arch-model-bundle/ui/wire-client
 */
export const ARCH_MODEL_CHANNEL = '/arch-model';
export const ARCH_MODEL_EVENTS_URL = '/api/arch-model/events';
function annotationMutationRequest(mutation) {
    switch (mutation.operation) {
        case 'add':
            return {
                endpoint: 'addAnnotation',
                payload: { path: mutation.path, ...mutation.input },
            };
        case 'reply':
            return {
                endpoint: 'replyAnnotation',
                payload: { path: mutation.path, id: mutation.id, ...mutation.input },
            };
        case 'set-status':
            return {
                endpoint: 'setAnnotationStatus',
                payload: { path: mutation.path, id: mutation.id, status: mutation.status },
            };
        case 'delete':
            return {
                endpoint: 'deleteAnnotation',
                payload: { path: mutation.path, id: mutation.id },
            };
        case 'clear-resolved':
            return {
                endpoint: 'clearResolvedAnnotations',
                payload: { path: mutation.path },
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
        async getTree(target, signal) {
            const res = await rpc.call(ARCH_MODEL_CHANNEL, 'getTree', target, signal);
            if (!res.ok)
                return { ok: false, error: res.error };
            return { ok: true, value: res.value };
        },
        async getDiagram(target, path, signal) {
            const res = await rpc.call(ARCH_MODEL_CHANNEL, 'getDiagram', { ...target, path }, signal);
            if (!res.ok)
                return { ok: false, error: res.error };
            return { ok: true, value: res.value };
        },
        async mutateAnnotation(target, mutation, signal) {
            return await submitAnnotationMutation(target, mutation, signal);
        },
        async addAnnotation(target, path, input, signal) {
            return await submitAnnotationMutation(target, { operation: 'add', path, input }, signal);
        },
        async replyAnnotation(target, path, id, input, signal) {
            return await submitAnnotationMutation(target, { operation: 'reply', path, id, input }, signal);
        },
        async setAnnotationStatus(target, path, id, status, signal) {
            return await submitAnnotationMutation(target, { operation: 'set-status', path, id, status }, signal);
        },
        async deleteAnnotation(target, path, id, signal) {
            return await submitAnnotationMutation(target, { operation: 'delete', path, id }, signal);
        },
        async clearResolvedAnnotations(target, path, signal) {
            return await submitAnnotationMutation(target, { operation: 'clear-resolved', path }, signal);
        },
        subscribeChanges(target, callbacks) {
            if (typeof EventSource === 'undefined') {
                callbacks.onStatus?.(false);
                return () => { };
            }
            const params = new URLSearchParams();
            if (target.workspaceRoot !== undefined && target.workspaceRoot.length > 0) {
                params.set('workspaceRoot', target.workspaceRoot);
            }
            if (target.sessionId !== undefined && target.sessionId.length > 0) {
                params.set('sessionId', target.sessionId);
            }
            const url = `${ARCH_MODEL_EVENTS_URL}?${params.toString()}`;
            const source = new EventSource(url, { withCredentials: true });
            const handleEvent = (raw) => {
                try {
                    const parsed = JSON.parse(String(raw.data));
                    if (parsed.tree !== undefined) {
                        callbacks.onTree(parsed.tree);
                    }
                    else if (typeof parsed.error?.message === 'string') {
                        callbacks.onError?.(parsed.error.message);
                    }
                }
                catch {
                    // Ignore malformed keepalive or partial frames.
                }
            };
            source.addEventListener('open', () => {
                callbacks.onStatus?.(true);
            });
            source.addEventListener('error', () => {
                callbacks.onStatus?.(false);
            });
            source.addEventListener('ready', handleEvent);
            source.addEventListener('changed', handleEvent);
            return () => {
                source.close();
                callbacks.onStatus?.(false);
            };
        },
    };
}
//# sourceMappingURL=wire-client.js.map
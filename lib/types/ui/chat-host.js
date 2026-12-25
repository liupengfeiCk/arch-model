/**
 * Host-adapter helpers for the companion chat: image admission, draft/send
 * lifecycle over the official ConversationController contract, thin durable
 * image loading, and pending-interaction reveal. No official feature value is
 * imported; capabilities are probed at runtime.
 * @module dsh-harness-arch-model-bundle/ui/chat-host
 */
export const DEFAULT_IMAGE_MEDIA_TYPES = [
    'image/png', 'image/jpeg', 'image/webp', 'image/gif',
];
/**
 * Admit only image files. Non-images and directories are rejected before any
 * createDrafts call. Limits mirror the main composer; an absent limits
 * projection falls through to the Host instead of permanently disabling.
 */
export function admitImageFiles(files, options = {}) {
    if (files.length === 0)
        return { ok: false, files: [], error: 'image.empty' };
    if (files.some(file => options.directories?.has(file))) {
        return { ok: false, files: [], error: 'image.directory' };
    }
    const mediaTypes = options.limits?.mediaTypes ?? DEFAULT_IMAGE_MEDIA_TYPES;
    const images = files.filter(file => mediaTypes.includes(file.type));
    if (images.length !== files.length)
        return { ok: false, files: [], error: 'image.nonImage' };
    if (options.limits !== undefined) {
        const limits = options.limits;
        if ((options.existingImageCount ?? 0) + images.length > limits.maxImagesPerMessage) {
            return { ok: false, files: [], error: 'image.tooMany' };
        }
        if (images.some(file => file.size > limits.maxImageBytes)) {
            return { ok: false, files: [], error: 'image.fileTooLarge' };
        }
        const total = (options.existingImageBytes ?? 0) + images.reduce((sum, file) => sum + file.size, 0);
        if (total > limits.maxMessageImageBytes)
            return { ok: false, files: [], error: 'image.totalTooLarge' };
    }
    return { ok: true, files: images };
}
function isImageCapable(value) {
    if (value === null || typeof value !== 'object')
        return false;
    const candidate = value;
    const uploads = candidate.fileUploads;
    const input = candidate.input;
    return typeof candidate.createDrafts === 'function'
        && typeof candidate.sendSession === 'function'
        && typeof candidate.releaseDraftAttachment === 'function'
        && typeof candidate.releaseDraftAttachments === 'function'
        && typeof uploads?.getSnapshot === 'function'
        && typeof uploads?.subscribe === 'function'
        && typeof input?.for === 'function';
}
/** Probe required ConversationController methods; absence hides image entry. */
const capabilityCache = new WeakMap();
export function probeConversationController(value) {
    if (!isImageCapable(value))
        return null;
    const cached = capabilityCache.get(value);
    if (cached !== undefined)
        return cached;
    const capability = {
        conversation: value,
        readInputPhase(binding) {
            try {
                const input = value.input.for(binding.ctx);
                const state = input.state;
                return state?.getSnapshot?.().phase ?? 'plain';
            }
            catch {
                return 'unavailable';
            }
        },
        readComposerBlock(binding) {
            const blocks = value.blocks;
            try {
                return blocks?.storeFor?.(binding.sessionId)?.getSnapshot?.() !== undefined;
            }
            catch {
                return false;
            }
        },
        readUploads: () => value.fileUploads.getSnapshot(),
        subscribeUploads: listener => value.fileUploads.subscribe(listener),
    };
    capabilityCache.set(value, capability);
    return capability;
}
function releaseDraftIds(conversation, ids) {
    for (const id of ids) {
        try {
            conversation.releaseDraftAttachment(id);
        }
        catch {
            // Best-effort per-item release; one failed release must not skip the rest.
        }
    }
}
/** Wait until every upload-backed draft is ready; absent entries send inline. */
function waitForUploads(capability, ids) {
    return new Promise((resolve, reject) => {
        let finished = false;
        let unsubscribe;
        const finish = (error) => {
            if (finished)
                return;
            finished = true;
            unsubscribe?.();
            if (error !== undefined)
                reject(error);
            else
                resolve();
        };
        const check = () => {
            if (finished)
                return;
            const uploads = capability.readUploads();
            for (const id of ids) {
                const upload = uploads[id];
                if (upload === undefined)
                    continue;
                if (upload.status === 'error') {
                    finish(new Error(upload.message ?? 'image upload failed'));
                    return;
                }
                if (upload.status !== 'ready')
                    return;
            }
            finish();
        };
        unsubscribe = capability.subscribeUploads(check);
        check();
    });
}
async function submitAccepted(conversation, binding, text, ids, signal) {
    let accepted = false;
    try {
        const outcome = await conversation.sendSession(binding.session, text, ids, 'queue', signal, () => { accepted = true; });
        if (accepted || outcome.kind === 'success') {
            return { ok: true, attachmentIds: ids };
        }
        releaseDraftIds(conversation, ids);
        return { ok: false, stage: 'send', error: 'send failed', keptText: true };
    }
    catch (error) {
        if (accepted)
            return { ok: true, attachmentIds: ids };
        releaseDraftIds(conversation, ids);
        return {
            ok: false,
            stage: 'send',
            error: error instanceof Error ? error.message : String(error),
            keptText: true,
        };
    }
}
/**
 * Send drafts already created at intake: wait for all upload-backed drafts to
 * be ready, submit through sendSession queue, and release only on failure
 * before Host acceptance. Accepted ids belong to the official echo.
 */
export async function sendPreparedImages(args) {
    if (args.attachmentIds.length === 0)
        return { ok: true, attachmentIds: [] };
    if (args.uploadImages) {
        try {
            await waitForUploads(args.capability, args.attachmentIds);
        }
        catch (error) {
            releaseDraftIds(args.capability.conversation, args.attachmentIds);
            return {
                ok: false,
                stage: 'upload',
                error: error instanceof Error ? error.message : String(error),
                keptText: true,
            };
        }
    }
    return submitAccepted(args.capability.conversation, args.binding, args.text, args.attachmentIds, args.signal);
}
/**
 * Thin per-binding durable-image loader: dedupes by attachmentId including
 * in-flight reads, creates only its own object URLs, and revokes them on
 * session switch/dispose. PendingSubmission preview URLs never enter it.
 */
export class ChatImageLoader {
    options;
    entries = new Map();
    disposed = false;
    constructor(options) {
        this.options = options;
    }
    peek(attachment) {
        return this.entries.get(attachment.attachmentId)?.url;
    }
    load(attachment) {
        if (this.disposed)
            return Promise.reject(new Error('image loader disposed'));
        const key = attachment.attachmentId;
        const existing = this.entries.get(key);
        if (existing !== undefined)
            return existing.promise;
        const create = this.options.createObjectURL ?? ((blob) => URL.createObjectURL(blob));
        const revoke = this.options.revokeObjectURL ?? ((url) => URL.revokeObjectURL(url));
        let resolvePromise;
        let rejectPromise;
        const promise = new Promise((resolve, reject) => {
            resolvePromise = resolve;
            rejectPromise = reject;
        });
        void promise.catch(() => { });
        const entry = {
            disposed: false,
            promise,
            reject: rejectPromise,
        };
        this.entries.set(key, entry);
        const fail = (error) => {
            if (!entry.disposed && !this.disposed) {
                rejectPromise(error instanceof Error ? error : new Error(String(error)));
            }
        };
        try {
            this.options.readAttachment(attachment).then((result) => {
                if (entry.disposed || this.disposed)
                    return;
                if (!result.ok) {
                    fail(new Error(result.error.message ?? 'image read failed'));
                    return;
                }
                const buffer = result.value.data;
                const url = create(new Blob([buffer], { type: attachment.mediaType }));
                if (entry.disposed || this.disposed) {
                    revoke(url);
                    return;
                }
                entry.url = url;
                resolvePromise(url);
            }, fail);
        }
        catch (error) {
            fail(error);
        }
        return promise;
    }
    dispose() {
        if (this.disposed)
            return;
        this.disposed = true;
        const revoke = this.options.revokeObjectURL ?? ((url) => URL.revokeObjectURL(url));
        for (const entry of this.entries.values()) {
            entry.disposed = true;
            if (entry.url !== undefined) {
                revoke(entry.url);
            }
            else {
                entry.reject(new Error('image loader disposed'));
            }
        }
        this.entries.clear();
    }
}
function isImageRef(value) {
    return value !== null && typeof value === 'object'
        && typeof value.attachmentId === 'string'
        && typeof value.mediaType === 'string';
}
/** Collect durable image sources from one user/steering content block list. */
export function collectContentImages(content) {
    const out = [];
    for (const block of content) {
        if (block === null || typeof block !== 'object')
            continue;
        const typed = block;
        if (typed.type === 'image' && isImageRef(typed.attachment)) {
            out.push({
                attachment: typed.attachment,
                ...(typed.attachment.name === undefined ? {} : { label: typed.attachment.name }),
            });
        }
    }
    return out;
}
/** Collect assistant image blocks; tool results and unknown blocks are ignored. */
export function collectAssistantImages(blocks) {
    const out = [];
    for (const block of blocks) {
        if (block.kind === 'image' && isImageRef(block.attachment)) {
            out.push({
                attachment: block.attachment,
                ...(block.attachment.name === undefined ? {} : { label: block.attachment.name }),
            });
        }
    }
    return out;
}
/** Extract placement=transcript echoes and their read-only preview sources. */
export function collectPendingEchoes(pending) {
    return pending.filter(item => item.placement === 'transcript').map(item => ({
        requestId: item.requestId,
        text: item.text,
        images: item.attachments.flatMap((raw) => {
            if (raw === null || typeof raw !== 'object')
                return [];
            const attachment = raw;
            if (attachment.type !== 'image' || typeof attachment.value?.previewUrl !== 'string')
                return [];
            return [{
                    preview: {
                        url: attachment.value.previewUrl,
                        ...(typeof attachment.value.name === 'string' ? { name: attachment.value.name } : {}),
                        ...(typeof attachment.value.width === 'number' ? { width: attachment.value.width } : {}),
                        ...(typeof attachment.value.height === 'number' ? { height: attachment.value.height } : {}),
                    },
                }];
        }),
    }));
}
/** Whether a durable node already carries the echo's rpc identity. */
export function nodeCarriesRequestId(node, requestId) {
    if (node.kind !== 'user' && node.kind !== 'steering')
        return false;
    const source = node.source;
    return source?.kind === 'user' && source.rpcId === requestId;
}
export function classifyPendingInteraction(kind) {
    return kind === 'approval' || kind === 'question' ? kind : 'unknown';
}
/**
 * Reveal the main chat composer: capture binding, optional openSession then
 * re-resolve binding, hide the arch tab (or collapse fallback), wait for the
 * composer seat, scroll/focus, and verify document.activeElement is inside it.
 */
export async function revealMainChat(ports) {
    const before = ports.getBinding(ports.sessionId);
    if (before === undefined)
        return { ok: false, error: 'binding unavailable' };
    try {
        ports.openSession?.(ports.sessionId);
        const after = ports.getBinding(ports.sessionId) ?? before;
        const tab = ports.tabsIn(ports.sessionId).find(candidate => candidate.kind === ports.archModelKind);
        let hiddenViaTab = false;
        if (tab !== undefined) {
            try {
                ports.hide(tab.id);
                hiddenViaTab = true;
            }
            catch {
                hiddenViaTab = false;
            }
        }
        if (!hiddenViaTab) {
            if (ports.isFullscreen?.() === true)
                ports.exitFullscreen?.();
            if (ports.isExpanded?.() === true)
                ports.toggleExpanded?.();
        }
        const seat = await (ports.waitForLayout?.() ?? Promise.resolve(ports.findComposerSeat?.() ?? null));
        if (seat === null)
            return { ok: false, error: 'composer seat not found' };
        const seatElement = seat;
        if (typeof seatElement.scrollIntoView === 'function')
            seatElement.scrollIntoView({ block: 'nearest' });
        ports.focusInput(after.ctx);
        const active = ports.activeElement?.() ?? (typeof document === 'undefined' ? null : document.activeElement);
        if (active === null || !seatElement.contains(active))
            return { ok: false, error: 'composer focus not confirmed' };
        return { ok: true };
    }
    catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
}
//# sourceMappingURL=chat-host.js.map
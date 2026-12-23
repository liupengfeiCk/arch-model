/**
 * Real-time view stream deep module.
 *
 * Binds one workspace target plus the active candidate selection to a shared
 * `WorkspaceStore` watcher and pushes ready / changed / heartbeat / error
 * frames through `ViewQuery`. Candidate fallback stays in the query/overlay
 * chain: the stream only forwards the selected tree and its invalid/cleared
 * markers. Re-selecting a candidate keeps the same shared watcher reference;
 * closing or switching workspaces releases it.
 *
 * Mirrors `ViewStream` in `.arch/arch-model/impl/protocol/class-boundary.mmd`
 * and the flow in `.arch/arch-model/impl/live/seq-stream.mmd`.
 *
 * @module dsh-harness-arch-model-bundle/view-stream
 */
import type { LiveFrameError, LiveFramePayload, LiveFrameType } from './dto/stream.ts';
import type { ViewQueryOperations } from './view-query.ts';
import type { WorkspaceStore, WorkspaceTarget } from './workspace-store.ts';
export type ViewStreamFrameType = LiveFrameType;
export type ViewStreamErrorPayload = LiveFrameError;
/** Payload pushed over one live selection stream; shared strict wire DTO. */
export type ViewStreamFrame = LiveFramePayload;
export interface ViewStreamOpenOptions {
    readonly proposalId?: string;
    readonly heartbeatMs?: number;
    readonly signal?: AbortSignal;
    readonly onFrame: (frame: ViewStreamFrame) => void;
}
export interface ViewStreamSubscription {
    /** Switch candidate selection without dropping the shared watcher reference. */
    rebind(proposalId?: string): Promise<void>;
    /** Release this stream's watcher reference, heartbeat and pending queries. */
    close(): void;
}
/**
 * Owns live selection channels over shared `WorkspaceStore` watchers.
 * It delegates all query, candidate fallback and watcher-rebuild semantics.
 */
export declare class ViewStream {
    private readonly store;
    private readonly query;
    constructor(store: WorkspaceStore, query: ViewQueryOperations);
    /**
     * Resolve the target, acquire its shared watcher and push the initial frame.
     * Entry errors (no workspace/ambiguity) reject before a stream is returned;
     * query errors after subscription become error frames.
     */
    open(target: WorkspaceTarget, options: ViewStreamOpenOptions): Promise<ViewStreamSubscription>;
}
//# sourceMappingURL=view-stream.d.ts.map
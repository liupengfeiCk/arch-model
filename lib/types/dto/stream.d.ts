/**
 * Shared live stream DTO contract (`impl/live/dto-stream.mmd`).
 *
 * Every frame carries the complete strict field set: selection frames carry a
 * tree, heartbeat/error frames carry a null tree, and only error frames carry
 * an error payload. There are no optional compatibility fields.
 * @module dsh-harness-arch-model-bundle/dto/stream
 */
import type { ArchTree } from './view.ts';
export type LiveFrameType = 'ready' | 'changed' | 'heartbeat' | 'error';
export type LiveFrameErrorCode = 'bad-request' | 'no-workspace' | 'invalid-path' | 'ambiguous' | 'not-found' | 'read-failed';
export interface LiveFrameError {
    readonly code: LiveFrameErrorCode;
    readonly message: string;
}
interface LiveFrameEnvelope {
    /** Candidate selection; null selects the formal revision. */
    readonly proposalId: string | null;
    readonly candidateInvalid: boolean;
    readonly candidateCleared: boolean;
    readonly timestamp: number;
}
export interface LiveSelectionFrame extends LiveFrameEnvelope {
    readonly type: 'ready' | 'changed';
    readonly tree: ArchTree;
    readonly error: null;
}
export interface LiveHeartbeatFrame extends LiveFrameEnvelope {
    readonly type: 'heartbeat';
    readonly tree: null;
    readonly error: null;
}
export interface LiveErrorFrame extends LiveFrameEnvelope {
    readonly type: 'error';
    readonly tree: null;
    readonly error: LiveFrameError;
}
export type LiveFramePayload = LiveSelectionFrame | LiveHeartbeatFrame | LiveErrorFrame;
export declare class LiveFrameContractError extends Error {
    constructor(message: string);
}
/**
 * Strictly parse one wire frame. Missing compatibility fields, invalid
 * discriminant combinations and unknown error codes are rejected instead of
 * being papered over with optional fallbacks.
 */
export declare function parseLiveFramePayload(raw: unknown): LiveFramePayload;
export {};
//# sourceMappingURL=stream.d.ts.map
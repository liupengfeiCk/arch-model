/**
 * Host wire adapter for `ArchModelWire`:
 *   - RPC `/arch-model`: `getTree`, `getDiagram`
 *   - SSE `/api/arch-model/events`: real-time change notifications via `ArchModelService.subscribe()`
 *
 * Both endpoints ride on `ctx.connection` and inherit DSH's trust & cookie authentication.
 * Mirrors `ArchModelWire` in `.arch/arch-model/class.mmd` & `seq.mmd`.
 * @module dsh-harness-arch-model-bundle/wire
 */
import type { Context } from '@deepseek-ai/cordis';
import type { ConnectionRpcResult as RpcResult } from '@deepseek-ai/dsh-client-connection';
import { type ArchModelService } from '../index.ts';
export { ARCH_MODEL_CHANNEL, ARCH_MODEL_EVENTS_PATH, ARCH_MODEL_MERMAID_ASSET_PATH, } from './schema.ts';
export declare class RpcEntryGuard {
    private readonly ctx;
    private readonly service;
    constructor(ctx: Context, service: ArchModelService);
    dispatch(endpoint: string, payload: unknown, signal?: AbortSignal): Promise<RpcResult<unknown>>;
}
export declare function dispatchArchModelRpc(ctx: Context, service: ArchModelService, endpoint: string, payload: unknown, signal?: AbortSignal): Promise<RpcResult<unknown>>;
export declare function handleArchModelEventsRequest(ctx: Context, service: ArchModelService, request: Request): Promise<Response>;
export declare function handleMermaidAssetRequest(): Promise<Response>;
export declare const name = "arch-model-wire";
export declare const inject: readonly ["connection", "webServer", "archModel"];
export declare function apply(ctx: Context): void;
//# sourceMappingURL=index.d.ts.map
/**
 * Host-side Mermaid parse/render adapter for `arch_diagram_check`.
 *
 * Mermaid + JSDOM run in a worker thread, so the host process never receives
 * temporary `window`/`document`/`mermaid` globals and a hung or oversized
 * diagram can be terminated without blocking the host tool queue.
 * @module dsh-harness-arch-model-bundle/diagram-render-adapter
 */
export type DiagramFailureStage = 'parse' | 'render';
export type DiagramRenderResult = {
    readonly ok: true;
} | {
    readonly ok: false;
    readonly stage: DiagramFailureStage;
    readonly error: string;
};
export interface DiagramRenderCheckOptions {
    readonly signal?: AbortSignal;
    readonly timeoutMs?: number;
}
export declare class DiagramRenderAdapter {
    private worker;
    private nextId;
    private readonly pending;
    private readonly terminations;
    private queue;
    private disposed;
    private readonly defaultTimeoutMs;
    constructor(defaultTimeoutMs?: number);
    /**
     * Validate one diagram. Calls are serialized; `signal` kills an active
     * worker, and `timeoutMs` terminates a hung render and returns a render
     * failure. Empty input is a parse-stage failure.
     */
    check(source: string, options?: DiagramRenderCheckOptions): Promise<DiagramRenderResult>;
    /**
     * Close the worker, pending calls, timers and listeners. Safe to call more
     * than once; a disposed adapter rejects new checks without spawning a worker.
     */
    dispose(): Promise<void>;
    private runOnce;
    private ensureWorker;
    private failWorker;
    private terminateWorker;
    private trackTermination;
}

/**
 * Host-side Mermaid parse/render adapter for `arch_diagram_check`.
 *
 * Mermaid + JSDOM run in a worker thread, so the host process never receives
 * temporary `window`/`document`/`mermaid` globals and a hung or oversized
 * diagram can be terminated without blocking the host tool queue.
 * @module dsh-harness-arch-model-bundle/diagram-render-adapter
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
const DEFAULT_TIMEOUT_MS = 15_000;
function failMessage(error) {
    if (error instanceof Error)
        return error.message;
    const text = String(error);
    return text.length > 0 ? text : 'Unknown Mermaid error.';
}
function locateMermaidBundle() {
    const candidates = [
        new URL('../data/vendor/mermaid.min.js', import.meta.url),
        new URL('../../data/vendor/mermaid.min.js', import.meta.url),
        new URL('../../../data/vendor/mermaid.min.js', import.meta.url),
    ];
    for (const candidate of candidates) {
        if (existsSync(candidate))
            return fileURLToPath(candidate);
    }
    throw new Error('Unable to locate the offline Mermaid bundle at data/vendor/mermaid.min.js.');
}
function locateWorker() {
    const candidates = [
        // Built host bundle: tsc emits the worker next to its host types.
        new URL('./types/diagram-render-worker.js', import.meta.url),
        // Direct source / Vitest execution.
        new URL('./diagram-render-worker.ts', import.meta.url),
        new URL('./diagram-render-worker.js', import.meta.url),
    ];
    for (const candidate of candidates) {
        if (existsSync(candidate))
            return candidate;
    }
    throw new Error('Unable to locate the arch-model Mermaid worker.');
}
function abortedResult() {
    return { ok: false, stage: 'render', error: 'Diagram validation aborted.' };
}
export class DiagramRenderAdapter {
    worker;
    nextId = 0;
    pending = new Map();
    terminations = new Set();
    queue = Promise.resolve();
    disposed = false;
    defaultTimeoutMs;
    constructor(defaultTimeoutMs = DEFAULT_TIMEOUT_MS) {
        this.defaultTimeoutMs = defaultTimeoutMs;
    }
    /**
     * Validate one diagram. Calls are serialized; `signal` kills an active
     * worker, and `timeoutMs` terminates a hung render and returns a render
     * failure. Empty input is a parse-stage failure.
     */
    async check(source, options = {}) {
        if (this.disposed) {
            return { ok: false, stage: 'render', error: 'Diagram render adapter is disposed.' };
        }
        const signal = options.signal;
        if (signal?.aborted)
            return abortedResult();
        const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
        let release;
        const output = new Promise((resolve) => { release = resolve; });
        this.queue = this.queue.then(async () => {
            if (this.disposed) {
                release({ ok: false, stage: 'render', error: 'Diagram render adapter is disposed.' });
                return;
            }
            if (signal?.aborted) {
                release(abortedResult());
                return;
            }
            try {
                release(await this.runOnce(source, signal, timeoutMs));
            }
            catch (error) {
                release({ ok: false, stage: 'render', error: failMessage(error) });
            }
        }).catch(() => { });
        return await output;
    }
    /**
     * Close the worker, pending calls, timers and listeners. Safe to call more
     * than once; a disposed adapter rejects new checks without spawning a worker.
     */
    async dispose() {
        this.disposed = true;
        for (const [id, pending] of [...this.pending]) {
            this.pending.delete(id);
            pending.finish({ ok: false, stage: 'render', error: 'Diagram render adapter disposed.' });
        }
        const worker = this.worker;
        this.worker = undefined;
        if (worker !== undefined) {
            worker.removeAllListeners();
            this.trackTermination(worker.terminate());
        }
        await Promise.allSettled([...this.terminations]);
        await this.queue.catch(() => { });
    }
    runOnce(source, signal, timeoutMs) {
        const trimmed = source.trim();
        if (trimmed.length === 0) {
            return Promise.resolve({ ok: false, stage: 'parse', error: 'Diagram file is empty.' });
        }
        let worker;
        try {
            worker = this.ensureWorker();
        }
        catch (error) {
            return Promise.resolve({ ok: false, stage: 'render', error: failMessage(error) });
        }
        const id = ++this.nextId;
        return new Promise((resolve) => {
            let settled = false;
            let timer;
            const finish = (result) => {
                if (settled)
                    return;
                settled = true;
                if (timer !== undefined)
                    clearTimeout(timer);
                signal?.removeEventListener('abort', onAbort);
                this.pending.delete(id);
                if (![...this.pending.values()].some(item => item.worker === worker)) {
                    worker.unref();
                }
                resolve(result);
            };
            const onAbort = () => {
                finish(abortedResult());
                this.terminateWorker(worker);
            };
            timer = setTimeout(() => {
                finish({
                    ok: false,
                    stage: 'render',
                    error: `Diagram validation timed out after ${timeoutMs} ms.`,
                });
                this.terminateWorker(worker);
            }, Math.max(1, timeoutMs));
            if (signal?.aborted) {
                onAbort();
                return;
            }
            signal?.addEventListener('abort', onAbort, { once: true });
            this.pending.set(id, { finish, worker });
            worker.ref();
            try {
                worker.postMessage({ id, source: trimmed });
            }
            catch (error) {
                finish({ ok: false, stage: 'render', error: failMessage(error) });
            }
        });
    }
    ensureWorker() {
        if (this.worker !== undefined)
            return this.worker;
        const worker = new Worker(locateWorker(), {
            execArgv: [],
            env: {
                ...process.env,
                ARCH_MERMAID_BUNDLE: locateMermaidBundle(),
            },
        });
        // Idle workers must not keep a one-shot host process alive. `runOnce`
        // refs the worker while a check is pending.
        worker.unref();
        worker.on('message', (message) => {
            const pending = this.pending.get(message.id);
            if (pending === undefined)
                return;
            if (message.ok) {
                pending.finish({ ok: true });
            }
            else {
                pending.finish({
                    ok: false,
                    stage: message.stage === 'parse' ? 'parse' : 'render',
                    error: message.error ?? 'Unknown Mermaid error.',
                });
            }
        });
        worker.on('error', (error) => { this.failWorker(worker, failMessage(error)); });
        worker.on('exit', (code) => {
            if (this.worker === worker) {
                this.failWorker(worker, `Mermaid worker exited with code ${code}.`);
            }
        });
        this.worker = worker;
        return worker;
    }
    failWorker(worker, message) {
        if (this.worker === worker)
            this.worker = undefined;
        worker.removeAllListeners();
        for (const pending of [...this.pending.values()]) {
            if (pending.worker !== worker)
                continue;
            pending.finish({ ok: false, stage: 'render', error: message });
        }
        this.trackTermination(worker.terminate());
    }
    terminateWorker(worker) {
        if (this.worker === worker)
            this.worker = undefined;
        worker.removeAllListeners();
        this.trackTermination(worker.terminate());
    }
    trackTermination(termination) {
        const settled = termination.then(() => { }, () => { }).finally(() => {
            this.terminations.delete(settled);
        });
        this.terminations.add(settled);
    }
}

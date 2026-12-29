/**
 * Isolated Mermaid worker for `arch_diagram_check`.
 *
 * All JSDOM/global setup stays inside this worker process (thread), so the
 * host process never observes `window`, `document`, `mermaid` or bundle
 * globals. The main adapter terminates this worker on timeout/abort.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parentPort } from 'node:worker_threads';
import vm from 'node:vm';
const port = parentPort;
if (port === null)
    throw new Error('diagram-render-worker must run inside a worker thread.');
const bundlePath = process.env['ARCH_MERMAID_BUNDLE'];
if (bundlePath === undefined || bundlePath.length === 0) {
    throw new Error('ARCH_MERMAID_BUNDLE is not configured.');
}
const require = createRequire(import.meta.url);
const jsdom = require('jsdom');
const dom = new jsdom.JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
const svgPrototype = dom.window.SVGElement.prototype;
svgPrototype['getBBox'] = () => ({ x: 0, y: 0, width: 120, height: 28 });
svgPrototype['getComputedTextLength'] = () => 60;
const hostGlobal = globalThis;
for (const key of Object.getOwnPropertyNames(dom.window)) {
    if (key in hostGlobal)
        continue;
    try {
        hostGlobal[key] = dom.window[key];
    }
    catch {
        // Some JSDOM getters are not safe to read; Mermaid does not need them.
    }
}
hostGlobal['window'] = dom.window;
hostGlobal['document'] = dom.window.document;
hostGlobal['btoa'] = (value) => Buffer.from(String(value), 'utf8').toString('base64');
hostGlobal['atob'] = (value) => Buffer.from(String(value), 'base64').toString('utf8');
vm.runInThisContext(readFileSync(bundlePath, 'utf8'), { filename: bundlePath });
const mermaid = hostGlobal['mermaid'];
if (mermaid === undefined || typeof mermaid.parse !== 'function' || typeof mermaid.render !== 'function') {
    throw new Error('Offline Mermaid bundle did not expose parse/render.');
}
mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    flowchart: { htmlLabels: true, useMaxWidth: false, curve: 'linear' },
    sequence: { useMaxWidth: false },
    class: { htmlLabels: true, useMaxWidth: false },
    state: { useMaxWidth: false },
    er: { useMaxWidth: false },
});
function failMessage(error) {
    if (error instanceof Error)
        return error.message;
    const text = String(error);
    return text.length > 0 ? text : 'Unknown Mermaid error.';
}
port.on('message', async (request) => {
    const source = request.source.trim();
    if (source.length === 0) {
        port.postMessage({ id: request.id, ok: false, stage: 'parse', error: 'Diagram file is empty.' });
        return;
    }
    try {
        try {
            await mermaid.parse(source);
        }
        catch (error) {
            port.postMessage({ id: request.id, ok: false, stage: 'parse', error: failMessage(error) });
            return;
        }
        try {
            await mermaid.render(`arch-check-${request.id}`, source);
        }
        catch (error) {
            port.postMessage({ id: request.id, ok: false, stage: 'render', error: failMessage(error) });
            return;
        }
        port.postMessage({ id: request.id, ok: true });
    }
    catch (error) {
        port.postMessage({ id: request.id, ok: false, stage: 'render', error: failMessage(error) });
    }
});

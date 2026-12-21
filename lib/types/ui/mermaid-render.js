/**
 * Safe, serialized Mermaid SVG renderer with lazy offline loading from
 * `/api/arch-model/mermaid.js`, dark/light theme detection, and clean error
 * fallback (never throws or white-screens).
 * @module dsh-harness-arch-model-bundle/ui/mermaid-render
 */
const MERMAID_SCRIPT_URL = '/api/arch-model/mermaid.js';
let mermaidLoadPromise = null;
let renderCounter = 0;
let lastTheme;
let renderQueue = Promise.resolve();
function loadMermaid() {
    if (typeof window !== 'undefined' && window.mermaid !== undefined) {
        return Promise.resolve(window.mermaid);
    }
    if (mermaidLoadPromise !== null)
        return mermaidLoadPromise;
    mermaidLoadPromise = new Promise((resolve, reject) => {
        if (typeof document === 'undefined') {
            reject(new Error('Mermaid rendering requires a browser document.'));
            return;
        }
        const existing = document.querySelector('script[data-dsh-arch-mermaid]');
        if (existing !== null) {
            if (window.mermaid !== undefined) {
                resolve(window.mermaid);
                return;
            }
            existing.addEventListener('load', () => {
                if (window.mermaid !== undefined)
                    resolve(window.mermaid);
                else
                    reject(new Error('Mermaid script loaded without exposing window.mermaid.'));
            }, { once: true });
            existing.addEventListener('error', () => {
                mermaidLoadPromise = null;
                reject(new Error(`Failed to load Mermaid renderer from ${MERMAID_SCRIPT_URL}.`));
            }, { once: true });
            return;
        }
        const script = document.createElement('script');
        script.src = MERMAID_SCRIPT_URL;
        script.async = true;
        script.dataset['dshArchMermaid'] = '1';
        script.onload = () => {
            if (window.mermaid !== undefined)
                resolve(window.mermaid);
            else {
                mermaidLoadPromise = null;
                reject(new Error('Mermaid script loaded without exposing window.mermaid.'));
            }
        };
        script.onerror = () => {
            mermaidLoadPromise = null;
            script.remove();
            reject(new Error(`Failed to load Mermaid renderer from ${MERMAID_SCRIPT_URL}.`));
        };
        document.head.appendChild(script);
    });
    return mermaidLoadPromise;
}
function detectDarkTheme() {
    if (typeof document === 'undefined')
        return false;
    // DSH's theme presenter paints dark mode as a body attribute
    // (`body[data-ds-dark-theme]`); check it first so Mermaid matches the app
    // palette instead of falling back to the OS preference.
    const body = document.body;
    if (body?.hasAttribute('data-ds-dark-theme'))
        return true;
    if (body?.dataset['dsDarkTheme'] !== undefined)
        return true;
    const root = document.documentElement;
    const attr = root.getAttribute('data-theme') ?? root.getAttribute('data-color-scheme') ?? '';
    if (attr.toLowerCase().includes('dark'))
        return true;
    if (attr.toLowerCase().includes('light'))
        return false;
    if (root.classList.contains('dark'))
        return true;
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        return window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    return false;
}
function ensureInitialized(api, theme) {
    if (lastTheme === theme)
        return;
    api.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        suppressErrorRendering: true,
        theme,
        flowchart: { htmlLabels: true, useMaxWidth: false, curve: 'linear', nodeSpacing: 40, rankSpacing: 52 },
        sequence: {
            useMaxWidth: false,
            messageFontSize: 16,
            actorFontSize: 16,
            noteFontSize: 15,
        },
        class: { htmlLabels: true, useMaxWidth: false },
        state: { useMaxWidth: false },
        er: { useMaxWidth: false },
    });
    lastTheme = theme;
}
/**
 * Render Mermaid source text to sanitized SVG.
 * On syntax or layout errors, returns `{ ok: false, error }` so the UI can
 * gracefully show the error banner alongside raw `.mmd` source.
 */
export function renderMermaidDiagram(source) {
    const trimmed = source.trim();
    if (trimmed.length === 0) {
        return Promise.resolve({ ok: false, error: 'Diagram file is empty.' });
    }
    let resolveResult;
    const output = new Promise((resolve) => {
        resolveResult = resolve;
    });
    renderQueue = renderQueue.then(async () => {
        const id = `arch-mmd-${Date.now()}-${++renderCounter}`;
        try {
            const api = await loadMermaid();
            const theme = detectDarkTheme() ? 'dark' : 'default';
            ensureInitialized(api, theme);
            const rendered = await api.render(id, trimmed);
            resolveResult({ ok: true, svg: rendered.svg });
        }
        catch (err) {
            if (typeof document !== 'undefined') {
                document.getElementById(`d${id}`)?.remove();
                document.getElementById(id)?.remove();
            }
            const message = err instanceof Error ? err.message : String(err);
            resolveResult({ ok: false, error: message });
        }
    });
    return output;
}
//# sourceMappingURL=mermaid-render.js.map
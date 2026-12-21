/**
 * Safe, serialized Mermaid SVG renderer with lazy offline loading from
 * `/api/arch-model/mermaid.js`, dark/light theme detection, and clean error
 * fallback (never throws or white-screens).
 * @module dsh-harness-arch-model-bundle/ui/mermaid-render
 */
export type MermaidRenderResult = {
    readonly ok: true;
    readonly svg: string;
} | {
    readonly ok: false;
    readonly error: string;
};
interface MermaidApi {
    initialize(config: Record<string, unknown>): void;
    render(id: string, text: string): Promise<{
        readonly svg: string;
    }>;
}
declare global {
    interface Window {
        mermaid?: MermaidApi;
    }
}
/**
 * Render Mermaid source text to sanitized SVG.
 * On syntax or layout errors, returns `{ ok: false, error }` so the UI can
 * gracefully show the error banner alongside raw `.mmd` source.
 */
export declare function renderMermaidDiagram(source: string): Promise<MermaidRenderResult>;
export {};
//# sourceMappingURL=mermaid-render.d.ts.map
/**
 * Pure native-click link resolution for `ArchWebView`.
 *
 * Only Mermaid's native `click Node "./target.mmd"` links are resolved:
 * relative (`./`, `../`), root-relative (`/` or `.arch/`) and exact
 * diagram/directory paths. Free-text path scanning, implicit text targets,
 * `.mmd` suffix completion and relative-then-root multi-candidate guessing
 * are intentionally removed (e4).
 *
 * @module dsh-harness-arch-model-bundle/ui/nav-links
 */
import type { ArchTree } from './types.ts';
export type ResolvedDiagramLink = {
    readonly kind: 'diagram';
    readonly path: string;
} | {
    readonly kind: 'external';
    readonly url: string;
} | {
    readonly kind: 'missing';
    readonly rawHref: string;
};
/**
 * Resolve a clicked native Mermaid `href` against the current diagram and
 * `.arch/` tree. No implicit/token/suffix fallback is attempted here.
 */
export declare function resolveDiagramLink(rawHref: string, currentPath: string | null, tree: ArchTree | null): ResolvedDiagramLink;
export { ancestorDirs } from './board-state.ts';
//# sourceMappingURL=nav-links.d.ts.map
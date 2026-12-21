/**
 * Pure `.arch/` diagram link resolution & implicit path detection for `ArchWebView`.
 * Supports standard Mermaid `click Node "./target.mmd"` links (relative, root-relative,
 * directory targets, and optional `.mmd` suffix) plus safe detection of explicit
 * `.arch/` path references in diagrams where Mermaid has no native `click` syntax
 * (e.g., `sequenceDiagram` / `stateDiagram-v2`).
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
 * Resolve a clicked `href` from a Mermaid SVG against the current diagram and `.arch/` tree.
 */
export declare function resolveDiagramLink(rawHref: string, currentPath: string | null, tree: ArchTree | null): ResolvedDiagramLink;
/**
 * Return every ancestor directory path for a diagram path so collapsed directories
 * (including `impl/`) can be auto-expanded on navigation.
 * Example: `'agent-team/impl/seq-cleanup.mmd'` -> `['agent-team', 'agent-team/impl']`.
 */
export declare function ancestorDirs(diagramPath: string): string[];
/**
 * Safely detect an unambiguous reference to an existing `.arch/` diagram inside
 * free-form SVG text (for `sequenceDiagram` / `stateDiagram-v2` and legacy diagrams
 * without explicit Mermaid `click` links). Only resolves tokens that match a real
 * diagram/directory in `tree` and differ from `currentPath`.
 */
export declare function findImplicitDiagramTarget(text: string, currentPath: string | null, tree: ArchTree | null): string | null;
//# sourceMappingURL=nav-links.d.ts.map
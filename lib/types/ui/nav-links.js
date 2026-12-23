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
function normalizePosix(raw) {
    const parts = raw.replace(/\\/g, '/').split('/');
    const stack = [];
    for (const part of parts) {
        if (part === '' || part === '.')
            continue;
        if (part === '..') {
            if (stack.length > 0)
                stack.pop();
            continue;
        }
        stack.push(part);
    }
    return stack.join('/');
}
function dirnamePosix(path) {
    const idx = path.lastIndexOf('/');
    return idx === -1 ? '' : path.slice(0, idx);
}
function indexTree(nodes) {
    const diagrams = new Set();
    const dirs = new Map();
    const visit = (items) => {
        for (const node of items) {
            if (node.type === 'DIAGRAM') {
                diagrams.add(node.path);
            }
            else {
                dirs.set(node.path, node.children);
                visit(node.children);
            }
        }
    };
    visit(nodes);
    return { diagrams, dirs };
}
function pickEntryDiagramInDir(children) {
    const directDiagrams = children.filter(n => n.type === 'DIAGRAM');
    const preferredNames = ['context.mmd', 'overview.mmd', 'domain.mmd', 'flow.mmd'];
    for (const name of preferredNames) {
        const found = directDiagrams.find(d => d.name.toLowerCase() === name);
        if (found !== undefined)
            return found.path;
    }
    if (directDiagrams.length > 0)
        return directDiagrams[0].path;
    const queue = [...children];
    let firstAny = null;
    while (queue.length > 0) {
        const cur = queue.shift();
        if (cur.type === 'DIAGRAM') {
            if (firstAny === null)
                firstAny = cur.path;
            if (!cur.path.split('/').some(seg => seg.toLowerCase() === 'impl'))
                return cur.path;
        }
        else {
            queue.push(...cur.children);
        }
    }
    return firstAny;
}
function resolveExactCandidate(candidate, diagrams, dirs) {
    const clean = normalizePosix(candidate);
    if (clean.length === 0)
        return null;
    if (diagrams.has(clean))
        return clean;
    const dirChildren = dirs.get(clean);
    if (dirChildren !== undefined)
        return pickEntryDiagramInDir(dirChildren);
    return null;
}
/**
 * Resolve a clicked native Mermaid `href` against the current diagram and
 * `.arch/` tree. No implicit/token/suffix fallback is attempted here.
 */
export function resolveDiagramLink(rawHref, currentPath, tree) {
    const trimmed = rawHref.trim();
    if (trimmed.length === 0)
        return { kind: 'missing', rawHref };
    if (/^(?:https?:|mailto:)/i.test(trimmed)) {
        return { kind: 'external', url: trimmed };
    }
    if (tree === null)
        return { kind: 'missing', rawHref };
    const withoutFrag = trimmed.split(/[?#]/, 1)[0] ?? '';
    const stripped = withoutFrag
        .replace(/^\/\.arch\//i, '')
        .replace(/^\.arch\//i, '');
    const { diagrams, dirs } = indexTree(tree.nodes);
    if (stripped === '' || stripped === '/' || stripped === '.') {
        const rootEntry = pickEntryDiagramInDir(tree.nodes);
        return rootEntry !== null
            ? { kind: 'diagram', path: rootEntry }
            : { kind: 'missing', rawHref };
    }
    let candidate;
    if (stripped.startsWith('./') || stripped.startsWith('../')) {
        if (currentPath === null)
            return { kind: 'missing', rawHref };
        const currentDir = dirnamePosix(currentPath);
        candidate = currentDir.length > 0 ? `${currentDir}/${stripped}` : stripped;
    }
    else if (stripped.startsWith('/')) {
        candidate = stripped.slice(1);
    }
    else {
        // Unprefixed links are explicit `.arch/`-root paths; no second
        // current-directory candidate is guessed.
        candidate = stripped;
    }
    const hit = resolveExactCandidate(candidate, diagrams, dirs);
    return hit !== null
        ? { kind: 'diagram', path: hit }
        : { kind: 'missing', rawHref };
}
export { ancestorDirs } from "./board-state.js";
//# sourceMappingURL=nav-links.js.map
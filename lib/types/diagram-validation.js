/**
 * Read-only validation of `.arch/**\/*.mmd` diagrams for `arch_diagram_check`.
 * Runs every diagram through parse then render, collects all failures in one
 * pass, and returns a structured report for the AI repair loop.
 * @module dsh-harness-arch-model-bundle/diagram-validation
 */
import { ArchNoWorkspaceError, ArchPathError } from "./types.js";
import { normalizeArchRelativePath } from "./store.js";
import { DiagramRenderAdapter, } from "./diagram-render-adapter.js";
function normalizeScopeEntry(raw) {
    const trimmed = raw.trim();
    if (trimmed.length === 0)
        throw new ArchPathError('Validation scope path must not be empty.');
    let normalized = trimmed.replaceAll('\\', '/');
    if (normalized.startsWith('./'))
        normalized = normalized.slice(2);
    if (normalized === '.arch' || normalized.startsWith('.arch/')) {
        const rest = normalized.slice('.arch'.length + (normalized === '.arch' ? 0 : 1));
        if (rest.replace(/\/+$/g, '').length === 0)
            return '';
        normalized = rest;
    }
    normalized = normalized.replace(/\/+$/g, '');
    if (normalized.length === 0
        || normalized.startsWith('/')
        || /^[A-Za-z]:\//.test(normalized)
        || normalized.split('/').some(segment => segment === '.' || segment === '..')) {
        throw new ArchPathError(`Validation scope path escapes .arch/: ${JSON.stringify(raw)}`);
    }
    if (normalized.toLowerCase().endsWith('.mmd')) {
        return normalizeArchRelativePath(normalized);
    }
    return normalized;
}
function buildReport(scope, scanned, failures) {
    const summary = {
        scanned,
        passed: scanned - failures.length,
        failed: failures.length,
    };
    if (scanned === 0) {
        return {
            ok: true,
            passed: false,
            allPassed: false,
            status: 'empty',
            scope,
            failures: [],
            summary,
            text: scope.length === 0
                ? '未找到可校验图谱：`.arch/` 下没有 `.mmd` 文件。任何后续架构图更改后仍须调用 arch_diagram_check 校验。'
                : `未找到可校验图谱：范围 ${scope.join(', ')} 下没有 \`.mmd\` 文件。任何后续架构图更改后仍须调用 arch_diagram_check 校验。`,
        };
    }
    if (failures.length === 0) {
        return {
            ok: true,
            passed: true,
            allPassed: true,
            status: 'passed',
            scope,
            failures: [],
            summary,
            text: `架构图校验全部通过：扫描 ${summary.scanned} 张，通过 ${summary.passed} 张，失败 0 张。任何后续架构图更改后仍须再次调用 arch_diagram_check 校验。`,
        };
    }
    const lines = failures.map(failure => `- ${failure.path} [${failure.stage}] ${failure.error}`);
    return {
        ok: false,
        passed: false,
        allPassed: false,
        status: 'failed',
        scope,
        failures,
        summary,
        text: `架构图校验失败：扫描 ${summary.scanned} 张，通过 ${summary.passed} 张，失败 ${summary.failed} 张。\n${lines.join('\n')}\n请修复上述图谱后再次调用 arch_diagram_check 复验。`,
    };
}
export class DiagramValidation {
    workspace;
    renderer;
    constructor(workspace, renderer = new DiagramRenderAdapter()) {
        this.workspace = workspace;
        this.renderer = renderer;
    }
    /** Close the renderer worker and all pending work owned by this service. */
    async dispose() {
        await this.renderer.dispose();
    }
    /**
     * Validate the selected diagrams. `scope` accepts diagram or directory paths
     * relative to `.arch/` (optionally prefixed with `.arch/`). With no scope,
     * all `.arch/**\/*.mmd` files are scanned. Every failure is collected before
     * returning; this method never writes diagrams.
     */
    async validate(target, scope, signal) {
        const workspaceRoot = await this.workspace.resolveWorkspaceRoot(target, signal);
        if (workspaceRoot === undefined) {
            throw new ArchNoWorkspaceError();
        }
        const { rootDir } = await this.workspace.resolveTreeRoot(workspaceRoot);
        const requested = typeof scope === 'string'
            ? [scope]
            : (scope === undefined ? [] : [...scope]);
        const normalizedRequested = requested.map(normalizeScopeEntry);
        const wholeWorkspace = normalizedRequested.length === 0
            || normalizedRequested.some(entry => entry.length === 0);
        const normalizedScope = wholeWorkspace ? [] : normalizedRequested;
        const allFiles = await this.workspace.listFiles(rootDir);
        const selected = normalizedScope.length === 0
            ? allFiles
            : allFiles.filter((file) => normalizedScope.some((entry) => (file === entry || (entry.endsWith('.mmd') ? false : file.startsWith(`${entry}/`)))));
        // Preserve a stable report order and avoid duplicate reads when scopes overlap.
        const unique = [...new Set(selected)].sort((a, b) => a.localeCompare(b));
        const failures = [];
        for (const path of unique) {
            if (signal?.aborted)
                throw new Error('arch_diagram_check aborted.');
            const source = await this.workspace.read(rootDir, path);
            const result = await this.renderer.check(source, signal === undefined ? {} : { signal });
            if (signal?.aborted)
                throw new Error('arch_diagram_check aborted.');
            if (!result.ok) {
                failures.push({ path, stage: result.stage, error: result.error });
            }
        }
        return buildReport(normalizedScope, unique.length, failures);
    }
}

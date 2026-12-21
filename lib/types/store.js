/**
 * Filesystem store for `.arch/` Mermaid diagrams with strict path containment,
 * workspace auto-discovery, and live filesystem watching.
 * Mirrors `ArchModelStore`, `ArchLocator` and `ArchLocation` in `.arch/arch-model/class.mmd` / `domain.mmd`.
 * @module dsh-harness-arch-model-bundle/store
 */
import { existsSync, readdirSync, realpathSync, watch } from 'node:fs';
import { readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, posix, relative, resolve } from 'node:path';
import { ARCH_DIR_NAME, ArchNotFoundError, ArchPathError, } from "./types.js";
/** Common heavy directories skipped while searching for nested `.arch/` roots. */
const DISCOVERY_IGNORED_DIRS = new Set(['node_modules', '.git']);
async function isDirectory(path) {
    try {
        return (await stat(path)).isDirectory();
    }
    catch {
        return false;
    }
}
/**
 * Normalize and validate a caller-supplied path relative to `.arch/`.
 * Rejects absolute paths, path traversal (`..`), NUL bytes, and non-`.mmd` files.
 */
export function normalizeArchRelativePath(rawPath) {
    const trimmed = rawPath.trim();
    if (trimmed.length === 0) {
        throw new ArchPathError('Diagram path must not be empty.');
    }
    if (trimmed.includes('\0')) {
        throw new ArchPathError('Diagram path must not contain NUL bytes.');
    }
    // Convert backslashes so Windows-style traversal cannot bypass checks.
    let normalized = trimmed.replaceAll('\\', '/');
    // Allow callers to pass either `context.mmd` or `.arch/context.mmd`,
    // while still rejecting absolute paths or upward traversal.
    if (normalized.startsWith('./')) {
        normalized = normalized.slice(2);
    }
    if (normalized === ARCH_DIR_NAME || normalized.startsWith(`${ARCH_DIR_NAME}/`)) {
        normalized = normalized.slice(ARCH_DIR_NAME.length + 1);
    }
    if (normalized.startsWith('/') || isAbsolute(trimmed) || /^[A-Za-z]:\//.test(normalized)) {
        throw new ArchPathError(`Diagram path must be relative to ${ARCH_DIR_NAME}/: ${JSON.stringify(rawPath)}`);
    }
    const segments = normalized.split('/').filter(s => s.length > 0);
    if (segments.length === 0 || segments.some(s => s === '.' || s === '..')) {
        throw new ArchPathError(`Diagram path escapes ${ARCH_DIR_NAME}/: ${JSON.stringify(rawPath)}`);
    }
    const clean = posix.join(...segments);
    if (!clean.toLowerCase().endsWith('.mmd')) {
        throw new ArchPathError(`Only .mmd diagram files under ${ARCH_DIR_NAME}/ can be read: ${JSON.stringify(rawPath)}`);
    }
    return clean;
}
function isInsideRoot(rootPath, targetPath) {
    const rel = relative(rootPath, targetPath);
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}
function isMissingError(err) {
    const code = err instanceof Error && 'code' in err ? err.code : undefined;
    return code === 'ENOENT' || code === 'ENOTDIR';
}
export class FsArchLocator {
    async locate(workspaceRoot) {
        const root = resolve(workspaceRoot);
        const defaultRoot = join(root, ARCH_DIR_NAME);
        if (await isDirectory(defaultRoot)) {
            return { state: 'FOUND', archRoot: defaultRoot, candidates: [defaultRoot] };
        }
        let frontier = [root];
        while (frontier.length > 0) {
            const candidates = [];
            const next = [];
            for (const dir of frontier) {
                let entries;
                try {
                    entries = await readdir(dir, { withFileTypes: true });
                }
                catch {
                    continue;
                }
                for (const entry of entries) {
                    const abs = join(dir, entry.name);
                    if (entry.name === ARCH_DIR_NAME) {
                        if (await isDirectory(abs))
                            candidates.push(abs);
                        continue;
                    }
                    if (!entry.isDirectory())
                        continue;
                    if (DISCOVERY_IGNORED_DIRS.has(entry.name))
                        continue;
                    next.push(abs);
                }
            }
            if (candidates.length > 0) {
                candidates.sort((a, b) => a.localeCompare(b));
                if (candidates.length === 1) {
                    return { state: 'FOUND', archRoot: candidates[0], candidates };
                }
                return { state: 'AMBIGUOUS', archRoot: null, candidates };
            }
            frontier = next;
        }
        return { state: 'ABSENT', archRoot: defaultRoot, candidates: [] };
    }
}
export class FsArchModelStore {
    debounceMs;
    constructor(options) {
        this.debounceMs = options?.debounceMs ?? 80;
    }
    async listFiles(rootDir) {
        const root = resolve(rootDir);
        let rootReal;
        try {
            const info = await stat(root);
            if (!info.isDirectory())
                return [];
            rootReal = await realpath(root);
        }
        catch (err) {
            if (isMissingError(err))
                return [];
            throw err;
        }
        const files = [];
        const walk = async (dirAbs, relPrefix) => {
            let entries;
            try {
                entries = await readdir(dirAbs, { withFileTypes: true });
            }
            catch (err) {
                if (isMissingError(err))
                    return;
                throw err;
            }
            for (const entry of entries) {
                if (entry.name.startsWith('.'))
                    continue;
                const childAbs = join(dirAbs, entry.name);
                const childRel = relPrefix === '' ? entry.name : `${relPrefix}/${entry.name}`;
                if (entry.isDirectory()) {
                    await walk(childAbs, childRel);
                }
                else if (entry.isFile() && entry.name.toLowerCase().endsWith('.mmd')) {
                    files.push(childRel);
                }
                else if (entry.isSymbolicLink()) {
                    // Only follow symlinks that resolve strictly inside `.arch/`.
                    try {
                        const targetReal = await realpath(childAbs);
                        if (!isInsideRoot(rootReal, targetReal))
                            continue;
                        const targetInfo = await stat(targetReal);
                        if (targetInfo.isDirectory()) {
                            await walk(childAbs, childRel);
                        }
                        else if (targetInfo.isFile() && entry.name.toLowerCase().endsWith('.mmd')) {
                            files.push(childRel);
                        }
                    }
                    catch {
                        // Broken or inaccessible symlink — ignore silently.
                    }
                }
            }
        };
        await walk(root, '');
        files.sort((a, b) => a.localeCompare(b));
        return files;
    }
    async resolveExistingFileRealPath(rootDir, relativePath) {
        const root = resolve(rootDir);
        const cleanRel = normalizeArchRelativePath(relativePath);
        const targetAbs = resolve(root, ...cleanRel.split('/'));
        if (!isInsideRoot(root, targetAbs)) {
            throw new ArchPathError(`Diagram path escapes ${ARCH_DIR_NAME}/: ${JSON.stringify(relativePath)}`);
        }
        let rootReal;
        try {
            rootReal = await realpath(root);
        }
        catch (err) {
            if (isMissingError(err)) {
                throw new ArchNotFoundError(`Diagram not found (no ${ARCH_DIR_NAME}/ directory in workspace): ${cleanRel}`);
            }
            throw err;
        }
        let targetReal;
        try {
            targetReal = await realpath(targetAbs);
        }
        catch (err) {
            if (isMissingError(err)) {
                throw new ArchNotFoundError(`Diagram not found under ${ARCH_DIR_NAME}/: ${cleanRel}`);
            }
            throw err;
        }
        if (!isInsideRoot(rootReal, targetReal)) {
            throw new ArchPathError(`Diagram symlink target escapes ${ARCH_DIR_NAME}/: ${cleanRel}`);
        }
        try {
            const info = await stat(targetReal);
            if (!info.isFile()) {
                throw new ArchNotFoundError(`Diagram path is not a file: ${cleanRel}`);
            }
            return targetReal;
        }
        catch (err) {
            if (err instanceof ArchNotFoundError)
                throw err;
            if (isMissingError(err)) {
                throw new ArchNotFoundError(`Diagram not found under ${ARCH_DIR_NAME}/: ${cleanRel}`);
            }
            throw err;
        }
    }
    async read(rootDir, relativePath) {
        const targetReal = await this.resolveExistingFileRealPath(rootDir, relativePath);
        try {
            return await readFile(targetReal, 'utf8');
        }
        catch (err) {
            if (isMissingError(err)) {
                throw new ArchNotFoundError(`Diagram not found under ${ARCH_DIR_NAME}/: ${relativePath}`);
            }
            throw err;
        }
    }
    async writeExisting(rootDir, relativePath, content) {
        const targetReal = await this.resolveExistingFileRealPath(rootDir, relativePath);
        await writeFile(targetReal, content, 'utf8');
    }
    watch(workspaceRoot, onChange) {
        const root = resolve(workspaceRoot);
        let closed = false;
        let timer;
        let workspaceWatcher;
        const fallbackWatchers = new Map();
        const retryTimers = new Set();
        const retryDelayMs = Math.max(25, this.debounceMs);
        const scheduleEmit = () => {
            if (closed)
                return;
            if (timer !== undefined)
                clearTimeout(timer);
            timer = setTimeout(() => {
                timer = undefined;
                if (!closed)
                    onChange();
            }, this.debounceMs);
        };
        const scheduleWatcherRetry = (retry) => {
            if (closed)
                return;
            const retryTimer = setTimeout(() => {
                retryTimers.delete(retryTimer);
                if (!closed)
                    retry();
            }, retryDelayMs);
            retryTimers.add(retryTimer);
        };
        const isRelevantArchPath = (filename) => {
            if (filename === null || filename === undefined)
                return true;
            const normalized = String(filename).replaceAll('\\', '/');
            return normalized.split('/').includes(ARCH_DIR_NAME);
        };
        const attachFallbackDir = (dir, retryOnFailure = false) => {
            if (closed || fallbackWatchers.has(dir) || !existsSync(dir))
                return;
            try {
                const watcher = watch(dir, (_event, filename) => {
                    const name = filename === null || filename === undefined ? '' : String(filename);
                    if (dir === root || name === ARCH_DIR_NAME || isRelevantArchPath(filename)) {
                        scheduleEmit();
                    }
                    if (name === ARCH_DIR_NAME)
                        attachDiscoveredArchDirs();
                });
                watcher.on('error', () => {
                    if (closed)
                        return;
                    if (fallbackWatchers.get(dir) === watcher)
                        fallbackWatchers.delete(dir);
                    try {
                        watcher.close();
                    }
                    catch { /* ignore */ }
                    // Isolate the failed watcher and rebuild it; the shared subscription
                    // returned to the caller stays valid while the underlying watcher is
                    // replaced.
                    scheduleWatcherRetry(() => {
                        if (closed || fallbackWatchers.has(dir) || !existsSync(dir))
                            return;
                        if (dir === root) {
                            attachFallbackDir(root, true);
                            attachDiscoveredArchDirs();
                        }
                        else {
                            attachArchTree(dir, true);
                        }
                    });
                });
                fallbackWatchers.set(dir, watcher);
            }
            catch {
                // Directory disappeared mid-attach, or the platform refused the new
                // watcher. A rebuild retries once a transient refusal clears.
                if (retryOnFailure && !closed && existsSync(dir)) {
                    scheduleWatcherRetry(() => {
                        if (closed || fallbackWatchers.has(dir) || !existsSync(dir))
                            return;
                        attachFallbackDir(dir, true);
                    });
                }
            }
        };
        const attachArchTree = (archRoot, retryOnFailure = false) => {
            const pending = [archRoot];
            while (pending.length > 0) {
                const dir = pending.pop();
                attachFallbackDir(dir, retryOnFailure);
                let entries;
                try {
                    entries = readdirSync(dir, { withFileTypes: true });
                }
                catch {
                    continue;
                }
                for (const entry of entries) {
                    if (entry.isDirectory() && !entry.name.startsWith('.')) {
                        pending.push(join(dir, entry.name));
                    }
                }
            }
        };
        const attachDiscoveredArchDirs = () => {
            const pending = [root];
            while (pending.length > 0) {
                const dir = pending.pop();
                let entries;
                try {
                    entries = readdirSync(dir, { withFileTypes: true });
                }
                catch {
                    continue;
                }
                for (const entry of entries) {
                    if (!entry.isDirectory())
                        continue;
                    const abs = join(dir, entry.name);
                    if (entry.name === ARCH_DIR_NAME) {
                        attachArchTree(abs);
                    }
                    else if (!DISCOVERY_IGNORED_DIRS.has(entry.name)) {
                        // Only walk directories that could lead to a nested `.arch/`.
                        // Keep this bounded by skipping unresolved heavy trees only via the ignore set.
                        pending.push(abs);
                    }
                }
            }
        };
        const attachWorkspaceWatcher = () => {
            if (closed || workspaceWatcher !== undefined || !existsSync(root))
                return;
            let rootTarget = root;
            try {
                rootTarget = realpathSync(root);
            }
            catch { /* ignore */ }
            try {
                const watcher = watch(rootTarget, { recursive: true }, (_event, filename) => {
                    if (isRelevantArchPath(filename))
                        scheduleEmit();
                });
                workspaceWatcher = watcher;
                watcher.on('error', () => {
                    if (closed)
                        return;
                    if (workspaceWatcher === watcher)
                        workspaceWatcher = undefined;
                    try {
                        watcher.close();
                    }
                    catch { /* ignore */ }
                    // Rebuild the recursive watcher while keeping the original `stop`
                    // handle valid. If recursion is unavailable on the retry, the
                    // fallback attaches through the catch path below.
                    scheduleWatcherRetry(() => {
                        if (closed || workspaceWatcher !== undefined)
                            return;
                        attachWorkspaceWatcher();
                    });
                });
            }
            catch {
                // Fallback for platforms without recursive fs.watch.
                attachFallbackDir(root);
                attachDiscoveredArchDirs();
            }
        };
        if (existsSync(root))
            attachWorkspaceWatcher();
        return () => {
            closed = true;
            if (timer !== undefined) {
                clearTimeout(timer);
                timer = undefined;
            }
            for (const retryTimer of retryTimers)
                clearTimeout(retryTimer);
            retryTimers.clear();
            if (workspaceWatcher !== undefined) {
                try {
                    workspaceWatcher.close();
                }
                catch { /* ignore */ }
                workspaceWatcher = undefined;
            }
            for (const watcher of fallbackWatchers.values()) {
                try {
                    watcher.close();
                }
                catch { /* ignore */ }
            }
            fallbackWatchers.clear();
        };
    }
}
//# sourceMappingURL=store.js.map
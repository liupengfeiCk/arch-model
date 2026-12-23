/**
 * Filesystem store for `.arch/` Mermaid diagrams with strict path containment,
 * workspace auto-discovery, and live filesystem watching.
 * Mirrors `ArchModelStore`, `ArchLocator` and `ArchLocation` in `.arch/arch-model/class.mmd` / `domain.mmd`.
 * @module dsh-harness-arch-model-bundle/store
 */
import { existsSync, readdirSync, realpathSync, watch } from 'node:fs';
import { lstat, readdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join, posix, relative, resolve } from 'node:path';
import { ARCH_DIR_NAME, ArchNotFoundError, ArchPathError, EVOLVE_DIR_NAME, } from "./types.js";
/** Common heavy directories skipped while searching for nested `.arch/` roots. */
const DISCOVERY_IGNORED_DIRS = new Set(['node_modules', '.git']);
async function isRealDirectory(path) {
    try {
        const info = await lstat(path);
        return !info.isSymbolicLink() && info.isDirectory();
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
        if (await isRealDirectory(defaultRoot)) {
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
                        if (await isRealDirectory(abs))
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
        try {
            const info = await lstat(root);
            if (info.isSymbolicLink() || !info.isDirectory())
                return [];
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
                // e5: never follow symbolic links while enumerating formal diagrams.
                if (entry.isSymbolicLink())
                    continue;
                const childAbs = join(dirAbs, entry.name);
                const childRel = relPrefix === '' ? entry.name : `${relPrefix}/${entry.name}`;
                if (entry.isDirectory()) {
                    await walk(childAbs, childRel);
                }
                else if (entry.isFile() && entry.name.toLowerCase().endsWith('.mmd')) {
                    files.push(childRel);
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
        try {
            const rootInfo = await lstat(root);
            if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) {
                throw new ArchNotFoundError(`Diagram not found (no ${ARCH_DIR_NAME}/ directory in workspace): ${cleanRel}`);
            }
        }
        catch (err) {
            if (err instanceof ArchNotFoundError)
                throw err;
            if (isMissingError(err)) {
                throw new ArchNotFoundError(`Diagram not found (no ${ARCH_DIR_NAME}/ directory in workspace): ${cleanRel}`);
            }
            throw err;
        }
        const segments = cleanRel.split('/');
        let cursor = root;
        let finalInfo;
        for (let i = 0; i < segments.length; i += 1) {
            cursor = join(cursor, segments[i]);
            let info;
            try {
                info = await lstat(cursor);
            }
            catch (err) {
                if (isMissingError(err)) {
                    throw new ArchNotFoundError(`Diagram not found under ${ARCH_DIR_NAME}/: ${cleanRel}`);
                }
                throw err;
            }
            // e5: any symbolic link inside the formal root is skipped, never followed.
            if (info.isSymbolicLink()) {
                throw new ArchNotFoundError(`Diagram path contains a symbolic link and is skipped: ${cleanRel}`);
            }
            if (i < segments.length - 1 && !info.isDirectory()) {
                throw new ArchNotFoundError(`Diagram path is not a file: ${cleanRel}`);
            }
            finalInfo = info;
        }
        if (finalInfo === undefined || !finalInfo.isFile()) {
            throw new ArchNotFoundError(`Diagram path is not a file: ${cleanRel}`);
        }
        return targetAbs;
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
        let workspaceGeneration = 0;
        let fallbackGeneration = 0;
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
            const generation = ++fallbackGeneration;
            try {
                let watcher;
                watcher = watch(dir, (event, filename) => {
                    const current = fallbackWatchers.get(dir);
                    if (closed
                        || watcher === undefined
                        || current === undefined
                        || current.watcher !== watcher
                        || current.generation !== generation) {
                        return;
                    }
                    const normalized = filename === null || filename === undefined
                        ? null
                        : String(filename).replaceAll('\\', '/');
                    if (dir === root) {
                        if (normalized === null || normalized.split('/').includes(ARCH_DIR_NAME)) {
                            scheduleEmit();
                        }
                        if (normalized === ARCH_DIR_NAME || (normalized !== null && normalized.split('/').includes(ARCH_DIR_NAME))) {
                            attachDiscoveredArchDirs();
                        }
                        return;
                    }
                    // Fallback watchers are attached per directory inside `.arch/`.
                    // Non-recursive fs.watch reports changes relative to the watched
                    // directory (e.g. `context.mmd`), not `.arch/context.mmd`; every
                    // event in the watched architecture subtree is relevant.
                    scheduleEmit();
                    if (event === 'rename')
                        attachArchTree(dir);
                });
                watcher.on('error', () => {
                    if (closed)
                        return;
                    const current = fallbackWatchers.get(dir);
                    if (watcher === undefined || current === undefined || current.watcher !== watcher || current.generation !== generation) {
                        return;
                    }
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
                fallbackWatchers.set(dir, { watcher, generation });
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
                    if (entry.isDirectory() && (!entry.name.startsWith('.') || entry.name === EVOLVE_DIR_NAME)) {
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
            const generation = ++workspaceGeneration;
            try {
                let watcher;
                watcher = watch(rootTarget, { recursive: true }, (_event, filename) => {
                    if (closed || watcher === undefined || workspaceGeneration !== generation || workspaceWatcher !== watcher)
                        return;
                    if (isRelevantArchPath(filename))
                        scheduleEmit();
                });
                workspaceWatcher = watcher;
                watcher.on('error', () => {
                    if (closed)
                        return;
                    if (watcher === undefined || workspaceGeneration !== generation || workspaceWatcher !== watcher)
                        return;
                    workspaceWatcher = undefined;
                    workspaceGeneration += 1;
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
            for (const entry of fallbackWatchers.values()) {
                try {
                    entry.watcher.close();
                }
                catch { /* ignore */ }
            }
            fallbackWatchers.clear();
        };
    }
}
//# sourceMappingURL=store.js.map
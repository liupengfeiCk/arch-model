/**
 * Filesystem store for `.arch/` Mermaid diagrams with strict path containment,
 * workspace auto-discovery, and live filesystem watching.
 * Mirrors `ArchModelStore`, `ArchLocator` and `ArchLocation` in `.arch/arch-model/class.mmd` / `domain.mmd`.
 * @module dsh-harness-arch-model-bundle/store
 */
import { type ArchLocation } from './types.ts';
export interface ArchModelStore {
    /** List all `.mmd` files relative to the given `.arch/` root using POSIX `/` separators. Returns `[]` if the root does not exist. */
    listFiles(rootDir: string): Promise<readonly string[]>;
    /** Read one `.mmd` file relative to the given `.arch/` root. Throws `ArchPathError` or `ArchNotFoundError`. */
    read(rootDir: string, relativePath: string): Promise<string>;
    /** Overwrite an existing `.mmd` file relative to the given `.arch/` root (strictly contained, never creates new files). */
    writeExisting(rootDir: string, relativePath: string, content: string): Promise<void>;
    /** Watch a workspace (and any nested `.arch/` targets) for changes. Returns a disposer. */
    watch(workspaceRoot: string, onChange: () => void): () => void;
}
/** Narrow formal-diagram face consumed by overlay/lifecycle code; no watcher requirement. */
export type ArchFileStore = Pick<ArchModelStore, 'listFiles' | 'read' | 'writeExisting'>;
/**
 * Auto-discover the modeling target root for a workspace:
 * workspace-root `.arch/` first, otherwise the shallowest nested `.arch/`.
 */
export interface ArchLocator {
    locate(workspaceRoot: string): Promise<ArchLocation>;
}
/**
 * Normalize and validate a caller-supplied path relative to `.arch/`.
 * Rejects absolute paths, path traversal (`..`), NUL bytes, and non-`.mmd` files.
 */
export declare function normalizeArchRelativePath(rawPath: string): string;
export declare class FsArchLocator implements ArchLocator {
    locate(workspaceRoot: string): Promise<ArchLocation>;
}
export declare class FsArchModelStore implements ArchModelStore {
    private readonly debounceMs;
    constructor(options?: {
        debounceMs?: number;
    });
    listFiles(rootDir: string): Promise<readonly string[]>;
    private resolveExistingFileRealPath;
    read(rootDir: string, relativePath: string): Promise<string>;
    writeExisting(rootDir: string, relativePath: string, content: string): Promise<void>;
    watch(workspaceRoot: string, onChange: () => void): () => void;
}
//# sourceMappingURL=store.d.ts.map
/**
 * Read-only validation of `.arch/**\/*.mmd` diagrams for `arch_diagram_check`.
 * Runs every diagram through parse then render, collects all failures in one
 * pass, and returns a structured report for the AI repair loop.
 * @module dsh-harness-arch-model-bundle/diagram-validation
 */
import type { WorkspaceStore, WorkspaceTarget } from './workspace-store.ts';
import { DiagramRenderAdapter, type DiagramFailureStage } from './diagram-render-adapter.ts';
export interface DiagramCheckFailure {
    readonly path: string;
    readonly stage: DiagramFailureStage;
    readonly error: string;
}
export interface DiagramCheckSummary {
    readonly scanned: number;
    readonly passed: number;
    readonly failed: number;
}
export interface DiagramCheckReport {
    readonly ok: boolean;
    readonly passed: boolean;
    readonly allPassed: boolean;
    readonly status: 'passed' | 'failed' | 'empty' | 'error';
    /** Requested path filters, relative to `.arch/`; empty means the whole workspace. */
    readonly scope: readonly string[];
    readonly failures: readonly DiagramCheckFailure[];
    readonly summary: DiagramCheckSummary;
    readonly text: string;
}
interface ValidationWorkspace {
    resolveWorkspaceRoot(target: WorkspaceTarget, signal?: AbortSignal): Promise<string | undefined>;
    resolveTreeRoot(workspaceRoot: string): Promise<{
        readonly rootDir: string;
    }>;
    listFiles(rootDir: string): Promise<readonly string[]>;
    read(rootDir: string, relativePath: string): Promise<string>;
}
export declare class DiagramValidation {
    private readonly workspace;
    private readonly renderer;
    constructor(workspace: ValidationWorkspace, renderer?: DiagramRenderAdapter);
    /** Close the renderer worker and all pending work owned by this service. */
    dispose(): Promise<void>;
    /**
     * Validate the selected diagrams. `scope` accepts diagram or directory paths
     * relative to `.arch/` (optionally prefixed with `.arch/`). With no scope,
     * all `.arch/**\/*.mmd` files are scanned. Every failure is collected before
     * returning; this method never writes diagrams.
     */
    validate(target: WorkspaceTarget, scope?: string | readonly string[], signal?: AbortSignal): Promise<DiagramCheckReport>;
}
/** Exported for tests that exercise the service with a WorkspaceStore. */
export type { ValidationWorkspace };
export type { WorkspaceStore };

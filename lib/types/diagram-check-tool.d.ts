/**
 * Host tool `arch_diagram_check`: the mandatory read-only validation entry
 * point for any architecture diagram change.
 * @module dsh-harness-arch-model-bundle/diagram-check-tool
 */
import type { DiagramValidation } from './diagram-validation.ts';
export declare const ARCH_DIAGRAM_CHECK_TOOL_NAME = "arch_diagram_check";
export interface ArchDiagramCheckToolExec {
    readonly agent?: {
        readonly session?: {
            readonly id?: string;
        };
    };
    readonly cwd?: string;
    readonly signal?: AbortSignal;
}
interface ToolParameterProperty {
    readonly type: string;
    readonly description?: string;
    readonly items?: {
        readonly type: string;
    };
}
interface ToolParametersSchema {
    readonly type: 'object';
    readonly properties: Record<string, ToolParameterProperty>;
    readonly required?: readonly string[];
    readonly additionalProperties?: boolean;
}
export interface ArchDiagramCheckToolDefinition {
    readonly name: string;
    readonly description: string;
    readonly parameters: ToolParametersSchema;
    readonly timeoutMs?: number;
    readonly output: {
        readonly schema: unknown;
        readonly render: (args: unknown, value: unknown) => readonly {
            readonly type: 'text';
            readonly text: string;
        }[];
    };
    readonly isConcurrencySafe: () => boolean;
    readonly execute: (args: Record<string, unknown>, exec?: ArchDiagramCheckToolExec) => Promise<unknown>;
}
export interface ArchDiagramCheckToolRegistrar {
    register(definition: ArchDiagramCheckToolDefinition): () => void;
}
export declare function createArchDiagramCheckTool(validation: Pick<DiagramValidation, 'validate'>, getService?: () => Pick<DiagramValidation, 'validate'> | undefined): ArchDiagramCheckToolDefinition;
export declare function registerArchDiagramCheckTool(tools: ArchDiagramCheckToolRegistrar, validation: Pick<DiagramValidation, 'validate'>, getService?: () => Pick<DiagramValidation, 'validate'> | undefined): () => void;
export {};

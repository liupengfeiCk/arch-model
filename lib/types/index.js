/**
 * Host entry for `dsh-harness-arch-model-bundle`: mounts `ctx.archModel`.
 * @module dsh-harness-arch-model-bundle
 */
import { ArchModelService } from "./service.js";
import { registerArchDiagramCheckTool } from "./diagram-check-tool.js";
export { ARCH_DIR_NAME, ArchAmbiguityError, ArchNoWorkspaceError, ArchNotFoundError, ArchPathError, EVOLVE_DIR_NAME, inferDiagramKind, } from "./types.js";
export { ProposalOverlay, ProposalMetadataError, normalizeProposalId, } from "./proposal-overlay.js";
export { ProposalLifecycle, ProposalLifecycleError, } from "./proposal-lifecycle.js";
export { ReviewLedger, } from "./review-ledger.js";
export { ArchModelService, } from "./service.js";
export { ViewQuery, buildArchTreeNodes, } from "./view-query.js";
export { ViewStream, } from "./view-stream.js";
export { RequestBoundary, } from "./request-boundary.js";
export { WorkspaceStore, } from "./workspace-store.js";
export { DiagramRenderAdapter, } from "./diagram-render-adapter.js";
export { DiagramValidation, } from "./diagram-validation.js";
export { ARCH_DIAGRAM_CHECK_TOOL_NAME, createArchDiagramCheckTool, registerArchDiagramCheckTool, } from "./diagram-check-tool.js";
export const name = 'arch-model';
function archModelOf(ctx) {
    // `ctx.get` is the inject-free service lookup; property access on `ctx`
    // requires an explicit inject declaration for that service name.
    return ctx.get('archModel');
}
export function apply(ctx) {
    ctx.plugin(ArchModelService);
    // `tools` is optional: load tool registration in a child fiber that waits
    // for the service, without making the core archModel plugin or wire pending.
    // Access to `child.tools` is valid because this child declares the inject.
    ctx.inject(['tools'], (child) => {
        const tools = child.tools;
        const getService = () => archModelOf(ctx)?.diagramValidation;
        const dispose = registerArchDiagramCheckTool(tools, {
            validate: async (target, scope, signal) => {
                const service = getService();
                if (service === undefined)
                    throw new Error('ArchModelService is not initialized.');
                return await service.validate(target, scope, signal);
            },
        }, getService);
        child.effect(() => () => { dispose(); });
    });
}

/**
 * Host entry for `dsh-harness-arch-model-bundle`: mounts `ctx.archModel`.
 * @module dsh-harness-arch-model-bundle
 */
import { ArchModelService } from "./service.js";
export { ARCH_DIR_NAME, ArchAmbiguityError, ArchNoWorkspaceError, ArchNotFoundError, ArchPathError, EVOLVE_DIR_NAME, inferDiagramKind, } from "./types.js";
export { ProposalOverlay, ProposalMetadataError, normalizeProposalId, } from "./proposal-overlay.js";
export { ProposalLifecycle, ProposalLifecycleError, } from "./proposal-lifecycle.js";
export { ReviewLedger, } from "./review-ledger.js";
export { ArchModelService, } from "./service.js";
export { ViewQuery, buildArchTreeNodes, } from "./view-query.js";
export { ViewStream, } from "./view-stream.js";
export { RequestBoundary, } from "./request-boundary.js";
export { WorkspaceStore, } from "./workspace-store.js";
export const name = 'arch-model';
export function apply(ctx) {
    ctx.plugin(ArchModelService);
}
//# sourceMappingURL=index.js.map
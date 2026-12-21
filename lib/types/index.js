/**
 * Host entry for `dsh-harness-arch-model-bundle`: mounts `ctx.archModel`.
 * @module dsh-harness-arch-model-bundle
 */
import { ArchModelService } from "./service.js";
export { ARCH_DIR_NAME, ArchAmbiguityError, ArchNotFoundError, ArchPathError, inferDiagramKind, } from "./types.js";
export { appendAnnotationToMermaid, appendReplyToMermaid, clearResolvedAnnotationsFromMermaid, countOpenAnnotations, deleteAnnotationFromMermaid, formatAnnotationLine, formatReplyLine, isAnnotationCommentLine, parseAnnotationLine, parseAnnotations, parseReplyLine, setAnnotationStatusInMermaid, stripAnnotationLines, } from "./annotations.js";
export { computeDiagramDiff, computeLineDiff, extractMermaidEntities, listRawGitChangedDiagrams, readHeadDiagram, resolveArchGitContext, } from "./git-diff.js";
export { FsArchLocator, FsArchModelStore, normalizeArchRelativePath, } from "./store.js";
export { AnnotationMutationPipeline, ArchModelService, DiagramRootResolver, buildArchTreeNodes, resolveSessionWorkspaceRoot, } from "./service.js";
export const name = 'arch-model';
export function apply(ctx) {
    ctx.plugin(ArchModelService);
}
//# sourceMappingURL=index.js.map
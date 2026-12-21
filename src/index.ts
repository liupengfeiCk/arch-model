/**
 * Host entry for `dsh-harness-arch-model-bundle`: mounts `ctx.archModel`.
 * @module dsh-harness-arch-model-bundle
 */

import type { Context } from '@deepseek-ai/cordis'
import { ArchModelService } from './service.ts'

export {
  ARCH_DIR_NAME,
  ArchAmbiguityError,
  ArchNotFoundError,
  ArchPathError,
  inferDiagramKind,
  type ArchModelChangeEvent,
  type ArchModelChangeReason,
  type ArchLocation,
  type ArchLocationState,
  type ArchTree,
  type Diagram,
  type DiagramKind,
  type TreeNode,
} from './types.ts'

export {
  appendAnnotationToMermaid,
  appendReplyToMermaid,
  clearResolvedAnnotationsFromMermaid,
  countOpenAnnotations,
  deleteAnnotationFromMermaid,
  formatAnnotationLine,
  formatReplyLine,
  isAnnotationCommentLine,
  parseAnnotationLine,
  parseAnnotations,
  parseReplyLine,
  setAnnotationStatusInMermaid,
  stripAnnotationLines,
  type AddAnnotationInput,
  type ArchAnnotation,
  type ArchAnnotationKind,
  type ArchAnnotationReply,
  type ArchAnnotationStatus,
  type ParsedReplyLine,
  type ReplyAnnotationInput,
} from './annotations.ts'

export {
  computeDiagramDiff,
  computeLineDiff,
  extractMermaidEntities,
  listRawGitChangedDiagrams,
  readHeadDiagram,
  resolveArchGitContext,
  type ArchGitContext,
  type ArchGitFileStatus,
  type DiagramDiff,
  type DiagramDiffLine,
  type DiagramNodeDiff,
  type DiagramRemovedNode,
} from './git-diff.ts'

export {
  FsArchLocator,
  FsArchModelStore,
  normalizeArchRelativePath,
  type ArchLocator,
  type ArchModelStore,
} from './store.ts'

export {
  AnnotationMutationPipeline,
  ArchModelService,
  DiagramRootResolver,
  buildArchTreeNodes,
  resolveSessionWorkspaceRoot,
  type AnnotationMutation,
  type ArchModelListener,
  type ArchStoreFactory,
  type ResolvedDiagramRoot,
} from './service.ts'

export const name = 'arch-model'

export function apply(ctx: Context): void {
  ctx.plugin(ArchModelService)
}

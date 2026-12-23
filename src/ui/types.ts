/**
 * Browser-facing DTO re-exports.
 *
 * The wire contracts live once under `src/dto/` and are shared with the host;
 * this module keeps existing `./types.ts` imports working without a mirrored
 * client-side DTO layer.
 * @module dsh-harness-arch-model-bundle/ui/types
 */

export type {
  AddAnnotationInput as AddAnnotationRequest,
  ArchAnnotation,
  ArchAnnotationKind,
  ArchAnnotationReply,
  ArchAnnotationStatus,
  ReplyAnnotationInput as ReplyAnnotationRequest,
  ReviewWriteOperation,
  ReviewWritePayload,
} from '../dto/review.ts'
export type {
  ArchComplexityLedger,
  ArchEdgeDecision,
  ArchEdgeVerdict,
  ArchEvolveStrategy,
  ArchProposalApproveResult,
  ArchProposalFileStatus,
  ArchProposalStatus,
  ArchProposalSummary,
} from '../dto/proposal.ts'
export type {
  ArchGitFileStatus,
  ArchTree,
  Diagram,
  DiagramDiff,
  DiagramDiffLine,
  DiagramKind,
  DiagramNodeDiff,
  DiagramRemovedNode,
  TreeNode,
} from '../dto/view.ts'
export type { LiveFramePayload, LiveFrameType } from '../dto/stream.ts'
export type {
  VoiceHostProviderInfo,
  VoiceProviderMode,
  VoiceStatus,
  VoiceTranscribeRequest,
  VoiceTranscribeResult,
} from '../dto/voice.ts'

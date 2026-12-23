/**
 * Wire channel constants and Zod schemas for `ArchModelWire`.
 * @module dsh-harness-arch-model-bundle/wire/schema
 */

import { z } from 'zod'

/** Authenticated RPC channel prefix for architecture tree and diagram reads. */
export const ARCH_MODEL_CHANNEL = '/arch-model'

/** Authenticated SSE route path below `/api` (`EventSource('/api/arch-model/events?...')`). */
export const ARCH_MODEL_EVENTS_PATH = '/api/arch-model/events'

/** Authenticated static asset path below `/api` serving standalone offline `mermaid.min.js`. */
export const ARCH_MODEL_MERMAID_ASSET_PATH = '/api/arch-model/mermaid.js'

const workspaceTargetSchema = z.object({
  sessionId: z.string().min(1).optional(),
  workspaceRoot: z.string().min(1).optional(),
}).refine(
  v => v.sessionId !== undefined || v.workspaceRoot !== undefined,
  { message: 'Either sessionId or workspaceRoot is required.' },
)

/** Request-level candidate selection; never part of the ReviewWritePayload DTO. */
const proposalSelectionSchema = z.object({
  proposalId: z.string().min(1).max(64).optional(),
})

const targetSchema = workspaceTargetSchema.and(proposalSelectionSchema)

export const getTreePayloadSchema = targetSchema

export const getDiagramPayloadSchema = targetSchema.and(z.object({
  path: z.string().min(1),
}))

export const annotationKindSchema = z.enum([
  'proposal',
  'impl',
  'question',
  'design',
  'commonality',
  'accidental',
  'drift',
])
export const annotationStatusSchema = z.enum(['open', 'resolved'])
export const edgeVerdictSchema = z.enum(['pending', 'keep', 'cut', 'discuss'])

export const addAnnotationPayloadSchema = targetSchema.and(z.object({
  path: z.string().min(1),
  author: z.string().min(1).max(64).optional(),
  kind: annotationKindSchema,
  targets: z.array(z.string().min(1).max(128)).min(1).max(32),
  message: z.string().min(1).max(2000),
}))

export const replyAnnotationPayloadSchema = targetSchema.and(z.object({
  path: z.string().min(1),
  id: z.string().min(1).max(64),
  author: z.string().min(1).max(64).optional(),
  message: z.string().min(1).max(2000),
}))

export const setAnnotationStatusPayloadSchema = targetSchema.and(z.object({
  path: z.string().min(1),
  id: z.string().min(1).max(64),
  status: annotationStatusSchema,
}))

export const deleteAnnotationPayloadSchema = targetSchema.and(z.object({
  path: z.string().min(1),
  id: z.string().min(1).max(64),
}))

export const clearResolvedAnnotationsPayloadSchema = targetSchema.and(z.object({
  path: z.string().min(1),
}))

export const setEdgeVerdictPayloadSchema = workspaceTargetSchema.and(z.object({
  proposalId: z.string().min(1).max(64),
  edgeId: z.string().min(1).max(64),
  verdict: edgeVerdictSchema,
}))

export const approveProposalPayloadSchema = workspaceTargetSchema.and(z.object({
  proposalId: z.string().min(1).max(64),
}))

export const discardProposalPayloadSchema = targetSchema

export const transcribeAudioPayloadSchema = z.object({
  audioBase64: z.string().min(1),
  mimeType: z.string().min(1).max(128).optional(),
  language: z.string().min(1).max(32).optional(),
  prompt: z.string().max(1000).optional(),
  providerMode: z.enum(['auto', 'host', 'custom']).optional(),
  customEndpoint: z.string().max(1024).optional(),
  customApiKey: z.string().max(512).optional(),
  customModel: z.string().max(128).optional(),
})

export type GetTreePayload = z.infer<typeof getTreePayloadSchema>
export type GetDiagramPayload = z.infer<typeof getDiagramPayloadSchema>
export type AddAnnotationPayload = z.infer<typeof addAnnotationPayloadSchema>
export type ReplyAnnotationPayload = z.infer<typeof replyAnnotationPayloadSchema>
export type SetAnnotationStatusPayload = z.infer<typeof setAnnotationStatusPayloadSchema>
export type DeleteAnnotationPayload = z.infer<typeof deleteAnnotationPayloadSchema>
export type ClearResolvedAnnotationsPayload = z.infer<typeof clearResolvedAnnotationsPayloadSchema>
export type SetEdgeVerdictPayload = z.infer<typeof setEdgeVerdictPayloadSchema>
export type ApproveProposalPayload = z.infer<typeof approveProposalPayloadSchema>
export type DiscardProposalPayload = z.infer<typeof discardProposalPayloadSchema>
export type TranscribeAudioPayload = z.infer<typeof transcribeAudioPayloadSchema>

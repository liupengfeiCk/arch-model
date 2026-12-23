/**
 * Wire channel constants and Zod schemas for `ArchModelWire`.
 * @module dsh-harness-arch-model-bundle/wire/schema
 */
import { z } from 'zod';
/** Authenticated RPC channel prefix for architecture tree and diagram reads. */
export declare const ARCH_MODEL_CHANNEL = "/arch-model";
/** Authenticated SSE route path below `/api` (`EventSource('/api/arch-model/events?...')`). */
export declare const ARCH_MODEL_EVENTS_PATH = "/api/arch-model/events";
/** Authenticated static asset path below `/api` serving standalone offline `mermaid.min.js`. */
export declare const ARCH_MODEL_MERMAID_ASSET_PATH = "/api/arch-model/mermaid.js";
export declare const getTreePayloadSchema: z.ZodIntersection<z.ZodObject<{
    sessionId: z.ZodOptional<z.ZodString>;
    workspaceRoot: z.ZodOptional<z.ZodString>;
}, z.core.$strip>, z.ZodObject<{
    proposalId: z.ZodOptional<z.ZodString>;
}, z.core.$strip>>;
export declare const getDiagramPayloadSchema: z.ZodIntersection<z.ZodIntersection<z.ZodObject<{
    sessionId: z.ZodOptional<z.ZodString>;
    workspaceRoot: z.ZodOptional<z.ZodString>;
}, z.core.$strip>, z.ZodObject<{
    proposalId: z.ZodOptional<z.ZodString>;
}, z.core.$strip>>, z.ZodObject<{
    path: z.ZodString;
}, z.core.$strip>>;
export declare const annotationKindSchema: z.ZodEnum<{
    proposal: "proposal";
    impl: "impl";
    question: "question";
    design: "design";
    commonality: "commonality";
    accidental: "accidental";
    drift: "drift";
}>;
export declare const annotationStatusSchema: z.ZodEnum<{
    open: "open";
    resolved: "resolved";
}>;
export declare const edgeVerdictSchema: z.ZodEnum<{
    pending: "pending";
    keep: "keep";
    cut: "cut";
    discuss: "discuss";
}>;
export declare const addAnnotationPayloadSchema: z.ZodIntersection<z.ZodIntersection<z.ZodObject<{
    sessionId: z.ZodOptional<z.ZodString>;
    workspaceRoot: z.ZodOptional<z.ZodString>;
}, z.core.$strip>, z.ZodObject<{
    proposalId: z.ZodOptional<z.ZodString>;
}, z.core.$strip>>, z.ZodObject<{
    path: z.ZodString;
    author: z.ZodOptional<z.ZodString>;
    kind: z.ZodEnum<{
        proposal: "proposal";
        impl: "impl";
        question: "question";
        design: "design";
        commonality: "commonality";
        accidental: "accidental";
        drift: "drift";
    }>;
    targets: z.ZodArray<z.ZodString>;
    message: z.ZodString;
}, z.core.$strip>>;
export declare const replyAnnotationPayloadSchema: z.ZodIntersection<z.ZodIntersection<z.ZodObject<{
    sessionId: z.ZodOptional<z.ZodString>;
    workspaceRoot: z.ZodOptional<z.ZodString>;
}, z.core.$strip>, z.ZodObject<{
    proposalId: z.ZodOptional<z.ZodString>;
}, z.core.$strip>>, z.ZodObject<{
    path: z.ZodString;
    id: z.ZodString;
    author: z.ZodOptional<z.ZodString>;
    message: z.ZodString;
}, z.core.$strip>>;
export declare const setAnnotationStatusPayloadSchema: z.ZodIntersection<z.ZodIntersection<z.ZodObject<{
    sessionId: z.ZodOptional<z.ZodString>;
    workspaceRoot: z.ZodOptional<z.ZodString>;
}, z.core.$strip>, z.ZodObject<{
    proposalId: z.ZodOptional<z.ZodString>;
}, z.core.$strip>>, z.ZodObject<{
    path: z.ZodString;
    id: z.ZodString;
    status: z.ZodEnum<{
        open: "open";
        resolved: "resolved";
    }>;
}, z.core.$strip>>;
export declare const deleteAnnotationPayloadSchema: z.ZodIntersection<z.ZodIntersection<z.ZodObject<{
    sessionId: z.ZodOptional<z.ZodString>;
    workspaceRoot: z.ZodOptional<z.ZodString>;
}, z.core.$strip>, z.ZodObject<{
    proposalId: z.ZodOptional<z.ZodString>;
}, z.core.$strip>>, z.ZodObject<{
    path: z.ZodString;
    id: z.ZodString;
}, z.core.$strip>>;
export declare const clearResolvedAnnotationsPayloadSchema: z.ZodIntersection<z.ZodIntersection<z.ZodObject<{
    sessionId: z.ZodOptional<z.ZodString>;
    workspaceRoot: z.ZodOptional<z.ZodString>;
}, z.core.$strip>, z.ZodObject<{
    proposalId: z.ZodOptional<z.ZodString>;
}, z.core.$strip>>, z.ZodObject<{
    path: z.ZodString;
}, z.core.$strip>>;
export declare const setEdgeVerdictPayloadSchema: z.ZodIntersection<z.ZodObject<{
    sessionId: z.ZodOptional<z.ZodString>;
    workspaceRoot: z.ZodOptional<z.ZodString>;
}, z.core.$strip>, z.ZodObject<{
    proposalId: z.ZodString;
    edgeId: z.ZodString;
    verdict: z.ZodEnum<{
        pending: "pending";
        keep: "keep";
        cut: "cut";
        discuss: "discuss";
    }>;
}, z.core.$strip>>;
export declare const approveProposalPayloadSchema: z.ZodIntersection<z.ZodObject<{
    sessionId: z.ZodOptional<z.ZodString>;
    workspaceRoot: z.ZodOptional<z.ZodString>;
}, z.core.$strip>, z.ZodObject<{
    proposalId: z.ZodString;
}, z.core.$strip>>;
export declare const discardProposalPayloadSchema: z.ZodIntersection<z.ZodObject<{
    sessionId: z.ZodOptional<z.ZodString>;
    workspaceRoot: z.ZodOptional<z.ZodString>;
}, z.core.$strip>, z.ZodObject<{
    proposalId: z.ZodOptional<z.ZodString>;
}, z.core.$strip>>;
export declare const transcribeAudioPayloadSchema: z.ZodObject<{
    audioBase64: z.ZodString;
    mimeType: z.ZodOptional<z.ZodString>;
    language: z.ZodOptional<z.ZodString>;
    prompt: z.ZodOptional<z.ZodString>;
    providerMode: z.ZodOptional<z.ZodEnum<{
        auto: "auto";
        host: "host";
        custom: "custom";
    }>>;
    customEndpoint: z.ZodOptional<z.ZodString>;
    customApiKey: z.ZodOptional<z.ZodString>;
    customModel: z.ZodOptional<z.ZodString>;
}, z.core.$strip>;
export type GetTreePayload = z.infer<typeof getTreePayloadSchema>;
export type GetDiagramPayload = z.infer<typeof getDiagramPayloadSchema>;
export type AddAnnotationPayload = z.infer<typeof addAnnotationPayloadSchema>;
export type ReplyAnnotationPayload = z.infer<typeof replyAnnotationPayloadSchema>;
export type SetAnnotationStatusPayload = z.infer<typeof setAnnotationStatusPayloadSchema>;
export type DeleteAnnotationPayload = z.infer<typeof deleteAnnotationPayloadSchema>;
export type ClearResolvedAnnotationsPayload = z.infer<typeof clearResolvedAnnotationsPayloadSchema>;
export type SetEdgeVerdictPayload = z.infer<typeof setEdgeVerdictPayloadSchema>;
export type ApproveProposalPayload = z.infer<typeof approveProposalPayloadSchema>;
export type DiscardProposalPayload = z.infer<typeof discardProposalPayloadSchema>;
export type TranscribeAudioPayload = z.infer<typeof transcribeAudioPayloadSchema>;
//# sourceMappingURL=schema.d.ts.map
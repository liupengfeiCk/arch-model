import { describe, expect, it } from 'vitest'
import type {
  ArchAnnotation,
  ArchAnnotationReply,
  ReviewWritePayload,
} from '../src/dto/review.ts'
import {
  addAnnotationPayloadSchema,
  replyAnnotationPayloadSchema,
} from '../src/wire/schema.ts'

describe('review DTO contract', () => {
  it('keeps source line optional on ReviewPayload and ReplyPayload and drops candidate id from ReviewWritePayload', () => {
    const reply: ArchAnnotationReply = {
      author: 'human',
      message: 'reply without source line',
    }
    const annotation: ArchAnnotation = {
      id: 'r1',
      author: 'human',
      kind: 'impl',
      status: 'open',
      targets: ['A'],
      message: 'annotation without source line',
      replies: [reply],
    }
    const write: ReviewWritePayload = {
      operation: 'add',
      path: 'flow.mmd',
      author: 'human',
      kind: 'impl',
      targets: ['A'],
      message: 'write without candidate id',
    }

    expect(annotation.line).toBeUndefined()
    expect(reply.line).toBeUndefined()
    expect('proposalId' in write).toBe(false)
  })

  it('validates review writes without a candidate id and keeps candidate selection as a separate request parameter', () => {
    const formal = addAnnotationPayloadSchema.safeParse({
      workspaceRoot: '/workspace',
      path: 'flow.mmd',
      author: 'human',
      kind: 'impl',
      targets: ['A'],
      message: 'formal write',
    })
    expect(formal.success).toBe(true)
    if (formal.success) expect(formal.data.proposalId).toBeUndefined()

    const candidate = addAnnotationPayloadSchema.safeParse({
      workspaceRoot: '/workspace',
      proposalId: 'plan-1',
      path: 'flow.mmd',
      author: 'human',
      kind: 'impl',
      targets: ['A'],
      message: 'candidate write',
    })
    expect(candidate.success).toBe(true)
    if (candidate.success) expect(candidate.data.proposalId).toBe('plan-1')

    const reply = replyAnnotationPayloadSchema.safeParse({
      workspaceRoot: '/workspace',
      path: 'flow.mmd',
      id: 'r1',
      message: 'reply',
    })
    expect(reply.success).toBe(true)
    if (reply.success) expect(reply.data.proposalId).toBeUndefined()
  })
})

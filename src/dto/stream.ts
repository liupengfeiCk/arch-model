/**
 * Shared live stream DTO contract (`impl/live/dto-stream.mmd`).
 *
 * Every frame carries the complete strict field set: selection frames carry a
 * tree, heartbeat/error frames carry a null tree, and only error frames carry
 * an error payload. There are no optional compatibility fields.
 * @module dsh-harness-arch-model-bundle/dto/stream
 */

import type { ArchTree } from './view.ts'

export type LiveFrameType = 'ready' | 'changed' | 'heartbeat' | 'error'

export type LiveFrameErrorCode =
  | 'bad-request'
  | 'no-workspace'
  | 'invalid-path'
  | 'ambiguous'
  | 'not-found'
  | 'read-failed'

export interface LiveFrameError {
  readonly code: LiveFrameErrorCode
  readonly message: string
}

interface LiveFrameEnvelope {
  /** Candidate selection; null selects the formal revision. */
  readonly proposalId: string | null
  readonly candidateInvalid: boolean
  readonly candidateCleared: boolean
  readonly timestamp: number
}

export interface LiveSelectionFrame extends LiveFrameEnvelope {
  readonly type: 'ready' | 'changed'
  readonly tree: ArchTree
  readonly error: null
}

export interface LiveHeartbeatFrame extends LiveFrameEnvelope {
  readonly type: 'heartbeat'
  readonly tree: null
  readonly error: null
}

export interface LiveErrorFrame extends LiveFrameEnvelope {
  readonly type: 'error'
  readonly tree: null
  readonly error: LiveFrameError
}

export type LiveFramePayload = LiveSelectionFrame | LiveHeartbeatFrame | LiveErrorFrame

export class LiveFrameContractError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LiveFrameContractError'
  }
}

const FRAME_TYPES: readonly LiveFrameType[] = ['ready', 'changed', 'heartbeat', 'error']
const ERROR_CODES: readonly LiveFrameErrorCode[] = [
  'bad-request',
  'no-workspace',
  'invalid-path',
  'ambiguous',
  'not-found',
  'read-failed',
]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requireField(record: Record<string, unknown>, key: string): unknown {
  if (!Object.hasOwn(record, key)) {
    throw new LiveFrameContractError(`Live frame is missing required field "${key}".`)
  }
  return record[key]
}

function readProposalId(record: Record<string, unknown>): string | null {
  const value = requireField(record, 'proposalId')
  if (value === null) return null
  if (typeof value !== 'string') {
    throw new LiveFrameContractError('Live frame field "proposalId" must be a string or null.')
  }
  return value
}

function readBoolean(record: Record<string, unknown>, key: string): boolean {
  const value = requireField(record, key)
  if (typeof value !== 'boolean') {
    throw new LiveFrameContractError(`Live frame field "${key}" must be a boolean.`)
  }
  return value
}

function readTimestamp(record: Record<string, unknown>): number {
  const value = requireField(record, 'timestamp')
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new LiveFrameContractError('Live frame field "timestamp" must be a finite number.')
  }
  return value
}

function readTree(record: Record<string, unknown>, required: boolean): ArchTree | null {
  const value = requireField(record, 'tree')
  if (value === null) {
    if (required) {
      throw new LiveFrameContractError('Selection frames must carry a non-null "tree".')
    }
    return null
  }
  if (!required) {
    throw new LiveFrameContractError('Only ready/changed frames may carry a non-null "tree".')
  }
  if (!isRecord(value) || typeof value.rootDir !== 'string' || !Array.isArray(value.nodes)) {
    throw new LiveFrameContractError('Live frame field "tree" must be an ArchTree payload.')
  }
  return value as unknown as ArchTree
}

function readError(record: Record<string, unknown>, required: boolean): LiveFrameError | null {
  const value = requireField(record, 'error')
  if (value === null) {
    if (required) {
      throw new LiveFrameContractError('Error frames must carry a non-null "error".')
    }
    return null
  }
  if (!required) {
    throw new LiveFrameContractError('Only error frames may carry a non-null "error".')
  }
  if (!isRecord(value) || typeof value.code !== 'string' || typeof value.message !== 'string') {
    throw new LiveFrameContractError('Live frame field "error" must carry code and message strings.')
  }
  if (!ERROR_CODES.includes(value.code as LiveFrameErrorCode)) {
    throw new LiveFrameContractError(`Unknown live frame error code "${value.code}".`)
  }
  return { code: value.code as LiveFrameErrorCode, message: value.message }
}

/**
 * Strictly parse one wire frame. Missing compatibility fields, invalid
 * discriminant combinations and unknown error codes are rejected instead of
 * being papered over with optional fallbacks.
 */
export function parseLiveFramePayload(raw: unknown): LiveFramePayload {
  if (!isRecord(raw)) {
    throw new LiveFrameContractError('Live frame must be a JSON object.')
  }
  const typeValue = requireField(raw, 'type')
  if (typeof typeValue !== 'string' || !FRAME_TYPES.includes(typeValue as LiveFrameType)) {
    throw new LiveFrameContractError('Live frame field "type" must be ready/changed/heartbeat/error.')
  }
  const type = typeValue as LiveFrameType
  const proposalId = readProposalId(raw)
  const candidateInvalid = readBoolean(raw, 'candidateInvalid')
  const candidateCleared = readBoolean(raw, 'candidateCleared')
  const timestamp = readTimestamp(raw)
  const isSelection = type === 'ready' || type === 'changed'
  const tree = readTree(raw, isSelection)
  const error = readError(raw, type === 'error')
  if (isSelection) {
    return { type, proposalId, tree: tree!, candidateInvalid, candidateCleared, error: null, timestamp }
  }
  if (type === 'heartbeat') {
    return { type, proposalId, tree: null, candidateInvalid, candidateCleared, error: null, timestamp }
  }
  return { type: 'error', proposalId, tree: null, candidateInvalid, candidateCleared, error: error!, timestamp }
}

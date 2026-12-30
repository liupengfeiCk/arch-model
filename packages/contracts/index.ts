import { z } from 'zod'

export const protocolVersion = 1
export const targets = ['codex', 'claude', 'cursor', 'vscode', 'generic'] as const
export type HostTarget = (typeof targets)[number]
export type AgentCapabilities = {
  shell: boolean
  mcp: string[]
  skillDiscovery: boolean
  sessionIdentity: 'host' | 'unknown'
  deepLink: boolean
  embeddedSession: boolean
}

export const governance = z.enum(['standard', 'strict'])
export type Governance = z.infer<typeof governance>
export const kinds = ['proposal', 'impl', 'question', 'design', 'commonality', 'accidental', 'drift'] as const
export const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/)
export const reviewId = z.string().regex(/^r(?:[0-9]+|-[a-z0-9]{6,12})$/)
const key = z.string().min(1).max(512)
const text = z.string().trim().min(1).max(16_384)
const paths = z.array(key).max(2048)
const targetsList = z
  .array(
    z
      .string()
      .regex(/^[^\s|,=]+$/)
      .max(256),
  )
  .max(256)
const scope = z
  .object({
    read: paths.default([]),
    write: paths.default([]),
    inputs: paths.default([]),
    exclude: paths.default([]),
  })
  .strict()
const decision = z
  .object({
    id,
    diagram: key,
    targets: targetsList.default([]),
    rule: text,
    cost: z.string().default(''),
    verdict: z.enum(['pending', 'discuss', 'keep', 'cut']).default('pending'),
    reason: text.optional(),
  })
  .passthrough()
export const proposalMeta = z
  .object({
    title: text,
    status: z.enum(['draft', 'approved']).default('draft'),
    scope: paths.min(1),
    sourceScope: scope.default({ read: [], write: [], inputs: [], exclude: [] }),
    governance: governance.optional(),
    strategy: z.enum(['localize', 'model-shift', 'refine-and-shift']).default('localize'),
    summary: z.string().max(32768).default(''),
    complexity: z
      .object({
        eliminatedAccidental: paths.default([]),
        localizedEssential: paths.default([]),
        newAbstractions: paths.default([]),
      })
      .passthrough()
      .optional(),
    edgeDecisions: z.array(decision).default([]),
    deletedDiagrams: paths.default([]),
    emptyTarget: z.boolean().default(false),
    documentationOnly: text.optional(),
    tests: z.array(z.object({ id, command: text, implIds: paths })).default([]),
  })
  .passthrough()
export type ProposalMeta = z.infer<typeof proposalMeta>
// Apply defaults once, after merging an edit with the existing draft.
const fields = proposalMeta.shape
const draftInput = proposalMeta.extend({
  status: fields.status.removeDefault().optional(),
  sourceScope: scope.optional(),
  strategy: fields.strategy.removeDefault().optional(),
  summary: fields.summary.removeDefault().optional(),
  edgeDecisions: fields.edgeDecisions.removeDefault().optional(),
  deletedDiagrams: paths.optional(),
  emptyTarget: z.boolean().optional(),
  tests: fields.tests.removeDefault().optional(),
})
export const stage = z.enum(['design', 'implementation'])
export type Stage = z.infer<typeof stage>
export const actions = [
  'approve',
  'authorize',
  'revoke',
  'pause',
  'resume',
  'replace',
  'discard',
  'abort',
  'archive',
  'confirm-review',
  'return',
  'accept-change',
  'restore-missing',
] as const
export type Action = (typeof actions)[number]
const view = { proposalId: id.nullable().optional() }
const file = { path: key }
const write = { operationId: id, taskId: id.optional() }
const version = { proposalRevision: key, stateRevision: key }
const proposal = { proposalId: id }
const change = { ...write, ...proposal, ...version }
const execution = { authorizationId: id, batchId: id.optional() }
const edit = {
  ...write,
  ...view,
  ...file,
  expectedRevision: key,
  proposalRevision: key.optional(),
  stateRevision: key.optional(),
}
const thread = { ...edit, reviewId, expectedThreadDigest: key }
const author = z
  .string()
  .regex(/^[^\s|=,\x00-\x1f]{1,64}$/)
  .optional()
const q = <T extends z.ZodRawShape>(shape: T) => z.strictObject(shape)
const reply = { author, message: text }
const confirmation = { confirmed: z.literal(true) }
const batch = { ...change, ...execution, batchId: id }
const result = { ...batch, summary: text, changedFiles: paths }
export const schemas = {
  get_status: q({}),
  get_tree: q(view),
  get_diagram: q({ ...view, ...file }),
  get_diff: q({ ...view, path: key.optional() }),
  diagram_check: q({ ...view, paths: paths.optional(), allProposals: z.boolean().optional() }),
  proposal_check: q({ ...proposal, paths: paths.optional() }),
  diagram_write: q({
    ...write,
    ...view,
    ...file,
    body: z.string().max(524288),
    intent: z.enum(['model', 'correct', 'candidate', 'implement']),
    basis: text.optional(),
    expectedRevision: key.nullable(),
    expectedSourceRevision: key.optional(),
    proposalRevision: key.optional(),
    stateRevision: key.optional(),
    authorizationId: id.optional(),
    batchId: id.optional(),
    mode: z.enum(['create', 'replace']).optional(),
  }),
  diagram_delete: q({
    ...change,
    ...execution,
    ...file,
    expectedRevision: key,
    transferImpl: z.boolean().optional(),
    ...confirmation,
  }),
  review_list: q({ ...view, path: key.optional(), open: z.boolean().optional() }),
  review_add: q({
    ...edit,
    ...reply,
    kind: z.enum(kinds),
    targets: targetsList.default(['diagram']),
    testFailure: z.boolean().optional(),
    origin: z.object({ path: key, ownerProposalId: id.nullable(), reviewId, threadDigest: key }).optional(),
  }),
  review_reply: q({ ...thread, ...reply }),
  review_resolve: q({ ...thread, rerunPassed: z.boolean().optional() }),
  review_reopen: q({ ...thread, ...confirmation }),
  review_delete: q({ ...thread, ...confirmation, reason: text }),
  review_clear_resolved: q({ ...edit, ...confirmation }),
  review_transfer: q({
    ...thread,
    ...confirmation,
    destination: key,
    destinationRevision: key,
    targets: targetsList,
  }),
  proposal_list: q({}),
  proposal_get: q(proposal),
  proposal_progress: q(proposal),
  proposal_diff: q(proposal),
  proposal_write: q({
    ...write,
    ...proposal,
    proposalRevision: key.nullable(),
    stateRevision: key.optional(),
    meta: draftInput,
    inherit: paths.optional(),
  }),
  proposal_rebase_preview: q(proposal),
  proposal_rebase: q({
    ...change,
    ...confirmation,
    choices: z.record(key, z.enum(['inherit', 'keep'])),
    scope: paths.optional(),
  }),
  proposal_decide: q({
    ...change,
    ...confirmation,
    decisionId: id,
    verdict: z.enum(['keep', 'cut', 'discuss', 'remove']),
    reason: text,
  }),
  proposal_action: q({
    ...change,
    ...confirmation,
    action: z.enum(actions),
    lockOnly: z.boolean().optional(),
    governance: governance.optional(),
    prior: z.object({ ...proposal, ...version }).optional(),
    reportId: id.optional(),
    reason: text.optional(),
    path: key.optional(),
    previewDigest: key,
  }),
  task_create: q({
    ...write,
    ...view,
    ...confirmation,
    mode: z.enum(['read-only', 'design', 'implement', 'review']),
    diagrams: z.array(z.object({ path: key, revision: key, nodeIds: targetsList.default([]) })).min(1),
    ttlSeconds: z.number().int().min(1).max(86400).optional(),
    proposalRevision: key.optional(),
    stateRevision: key.optional(),
    authorizationId: id.optional(),
    batchId: id.optional(),
  }),
  task_get: q({ taskId: id }),
  task_check: q({ taskId: id }),
  task_revoke: q({ operationId: id, taskId: id, ...confirmation }),
  batch_start: q({
    ...change,
    authorizationId: id,
    implIds: paths,
    files: paths,
    deletedFiles: paths.default([]),
    tests: paths,
    retryOf: id.optional(),
  }),
  batch_complete: q(result),
  batch_fail: q(result),
  test_record: q({
    ...batch,
    testId: id,
    sourceSnapshotId: key,
    command: text,
    cwd: key,
    startedAt: text,
    endedAt: text,
    exitCode: z.number().int().nullable(),
    outcome: z.enum(['passed', 'failed', 'cancelled', 'timeout', 'skipped']),
    log: key,
    logDigest: key,
  }),
  test_list: q(proposal),
  evidence_submit: q({
    ...change,
    stage,
    sourceSnapshotId: key,
    targetDigest: key,
    implIds: paths,
    verdict: z.enum(['passed', 'failed', 'unverified']),
    summary: text,
    reviewerId: key,
    batchIds: paths.default([]),
    testRunIds: paths.default([]),
    findings: z.array(z.object({ reviewId, blocking: z.boolean(), resolution: text.optional() })).default([]),
  }),
  evidence_list: q(proposal),
  evidence_recheck: q(proposal),
  operation_get: q({ operationId: id }),
  migration_preview: q({ ...view }),
  migration_apply: q({
    ...write,
    ...proposal,
    ...confirmation,
    previewDigest: key,
    scope: paths,
    choices: z.record(key, z.enum(['inherit', 'replace', 'create', 'delete'])),
    baselineConfirmed: z.literal(true),
  }),
  proposal_export: q({ ...proposal, confirmed: z.boolean(), previewDigest: key.optional() }),
  archive_export: q({ archiveId: id, confirmed: z.boolean(), previewDigest: key.optional() }),
  proposal_import: q({
    ...write,
    ...proposal,
    ...confirmation,
    bundle: z.unknown(),
    previewDigest: key.optional(),
  }),
  recovery_list: q({}),
  recovery_action: q({
    ...write,
    ...confirmation,
    archiveId: id.optional(),
    action: z.enum(['restore', 'purge', 'rollback', 'continue', 'isolate']),
    proposalId: id.optional(),
    previewDigest: key.optional(),
  }),
}
export type Op = keyof typeof schemas
export type Args<K extends Op> = z.infer<(typeof schemas)[K]>
export type Request<K extends Op = Op> = { [P in K]: { op: P; args: Args<P> } }[K]

export const human = new Set<Op>([
  'diagram_delete',
  'review_reopen',
  'review_delete',
  'review_clear_resolved',
  'review_transfer',
  'proposal_decide',
  'proposal_rebase',
  'proposal_action',
  'task_create',
  'task_revoke',
  'migration_apply',
  'proposal_export',
  'archive_export',
  'proposal_import',
  'recovery_action',
  'recovery_list',
  'migration_preview',
])
export const mutations = new Set<Op>([
  'diagram_write',
  'diagram_delete',
  'review_add',
  'review_reply',
  'review_resolve',
  'review_reopen',
  'review_delete',
  'review_clear_resolved',
  'review_transfer',
  'proposal_write',
  'proposal_rebase',
  'proposal_decide',
  'proposal_action',
  'task_create',
  'task_revoke',
  'batch_start',
  'batch_complete',
  'batch_fail',
  'test_record',
  'evidence_submit',
  'migration_apply',
  'proposal_import',
  'recovery_action',
])
export const operations = Object.keys(schemas) as Op[]
export const mcpOperations = operations.filter((op) => !human.has(op))
export function selectChannel(op: Op, capabilities: AgentCapabilities) {
  if (human.has(op)) return 'human'
  if (capabilities.mcp.includes('arch_' + op)) return 'mcp'
  return capabilities.shell ? 'cli' : 'text'
}

export class Problem extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status = 400,
    public readonly details?: unknown,
  ) {
    super(message)
  }
  toJSON() {
    return { code: this.code, message: this.message, details: this.details }
  }
}
export function asProblem(e: unknown) {
  if (e instanceof Problem) return e
  if (e instanceof z.ZodError) return new Problem('INVALID_DATA', 'Document failed validation', 422, e.issues)
  return new Problem('IO_ERROR', e instanceof Error ? e.message : String(e), 500)
}
export function ensure(
  value: unknown,
  code: string,
  message: string,
  status = 400,
  details?: unknown,
): asserts value {
  if (!value) throw new Problem(code, message, status, details)
}
export function parseRequest(op: Op, input: unknown): Request {
  ensure(Object.hasOwn(schemas, op), 'UNKNOWN_OPERATION', 'Unknown operation', 404)
  const parsed = schemas[op].safeParse(input)
  if (!parsed.success)
    throw new Problem('INVALID_INPUT', 'Request fields are invalid', 400, parsed.error.issues)
  return { op, args: parsed.data } as Request
}

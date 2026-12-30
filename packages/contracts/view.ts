import type { Action, Governance, ProposalMeta, kinds } from './index.ts'

export type Kind = (typeof kinds)[number]
export interface FileInfo {
  path: string
  kind: string
  source: string
  open: number
  revision: string
}
export interface Tree {
  revision: string
  proposalRevision?: string
  diagrams: FileInfo[]
  deleted: string[]
  deletedOpen: Record<string, number>
  errors: Record<string, string>
}
export interface Review {
  id: string
  ownerProposalId: string | null
  path: string
  kind: Kind
  status: 'open' | 'resolved'
  author: string
  targets: string[]
  message: string
  threadDigest: string
  replies: { author: string; message: string; extra?: string }[]
  unbound: string[]
  testFailure?: boolean
  rerunAfter?: number
}
export interface Diagram extends FileInfo {
  proposalId?: string | null
  body: string
  sourceRevision?: string
  deleted?: boolean
  previous?: string
  anchors: string[]
  stepDigests?: Record<string, string>
  reviews: Review[]
  links: {
    line: number
    anchor: string
    target?: string
    external?: string
    label: string
    raw: string
    type: string
    error?: string
  }[]
  issues: { line: number; message: string }[]
}
export interface Status {
  revision: string
  initialized: boolean
  archRootId: string
  projectRoot: string
  governance: Governance
  recoveryRequired: boolean
  transactionPending: boolean
  configError?: string
  items: {
    id: string
    title: string
    status: 'draft' | 'approved'
    governance: Governance
    remaining: number
  }[]
  errors: { id: string; message: string }[]
}
export interface Report {
  view: string
  coverage: 'full' | 'partial' | 'acceptance'
  status: string
  passed: boolean
  scannedPaths: string[]
  expectedPaths: string[]
  missingPaths: string[]
  skippedPaths: string[]
  failures: { path: string; stage: string; line?: number; error: string }[]
}
export interface ReviewIdentity {
  host?: string
  hostSessionId?: string
  mcpInstanceId?: string
  sessionTag?: string
}
export interface ProposalState {
  id: string
  meta: ProposalMeta
  phase: string
  governance: Governance
  targetDigest: string
  proposalRevision: string
  stateRevision: string
  previewDigest: string
  authorizationId: string | null
  available: Action[]
  blockers: string[]
  changed: string[]
  remaining: string[]
  conflicts: string[]
  entries: {
    path: string
    mode: string
    category: string
    remaining: boolean
    conflict: boolean
    current: string | null
    accept?: boolean
    restore?: boolean
  }[]
  threads: Review[]
  targetCheck: Report
  formalCheck?: Report
  checksPassed: boolean
  emptyDeletion: boolean
  strict?: {
    records: {
      reports: {
        id: string
        stage: string
        summary: string
        reviewerId: string
        identity: ReviewIdentity
        participants: ReviewIdentity[]
        identityHints: string[]
        independence: string
        confirmed?: boolean
        confirmable: boolean
        verdict: string
      }[]
      batches: { id: string; state: string }[]
      tests: {
        runId: string
        command: string
        verified: boolean
        current: boolean
        unverifiedReason?: string
        currentLogIssue?: string
      }[]
    }
  }
}
export interface Difference {
  path: string
  current?: string | null
  base?: string | null
  fileStatus: string
  error?: string
  from?: string
  conflict?: boolean
  index?: string
  worktree?: string
  lines: { type: 'context' | 'add' | 'del'; newLine?: number; oldLine?: number; text: string }[]
}

import { existsSync } from 'node:fs'
import { ensure, type ProposalMeta } from '../contracts/index.ts'
import {
  baseHashes,
  candidateDirectory,
  checkMeta,
  preservedBase,
  type Model,
  type Proposal,
} from './model.ts'
import { digest } from './paths.ts'
import { identity, inspectStrict, type Actor } from './strict.ts'
import type { Plan } from './plan.ts'
import { gitBinding, gitConflicts, head } from './git.ts'

function ensureIdFree(model: Model, name: string) {
  ensure(
    !existsSync(candidateDirectory(model.ws, name)),
    'ID_TAKEN',
    'Proposal id already exists: ' + name,
    409,
  )
}
export function verifyVersion(
  t: Plan,
  version: { proposalRevision?: string | null; stateRevision?: string },
) {
  ensure(
    t.proposalRevision === version.proposalRevision && t.stateRevision === version.stateRevision,
    'REVISION_CONFLICT',
    'Proposal changed. Reload the plan before continuing.',
    409,
    { proposalRevision: t.proposalRevision, stateRevision: t.stateRevision },
  )
}
export function record(p: Proposal, type: string, actor: Actor, extra: Record<string, unknown> = {}) {
  p.life.history.push({ type, at: new Date().toISOString(), channel: actor.channel, ...extra })
}
export function designer(p: Proposal, actor: Actor) {
  const who = identity(actor)
  if (!p.life.designers.some((v) => digest(v) === digest(who))) p.life.designers.push(who)
}
export function fresh(model: Model, name: string, meta: ProposalMeta, actor: Actor): Proposal {
  ensureIdFree(model, name)
  checkMeta(meta)
  const base = preservedBase(model.formal, meta.scope)
  const hashes = baseHashes(base)
  return {
    id: name,
    meta,
    life: { schemaVersion: 1, designers: [identity(actor)], history: [] },
    manifest: {
      schemaVersion: 1,
      scope: meta.scope,
      base: hashes,
      baseRevision: digest(hashes),
      modes: {},
      branch: gitBinding(model.ws),
      head: head(model.ws),
    },
    raw: new Map(),
    base,
    overrides: new Map(),
    discussions: { schemaVersion: 1, threads: {} },
    strict: { schemaVersion: 1, batches: [], tests: [], reports: [] },
  }
}
export function authorize(
  model: Model,
  p: Proposal,
  t: Plan,
  request: { authorizationId?: string; batchId?: string },
) {
  const a = p.life.approval
  ensure(
    a && a.authorized && a.authorized === request.authorizationId && !a.paused,
    'AUTHORIZATION_REQUIRED',
    'Current implementation authorization required',
    403,
  )
  ensure(
    a.targetDigest === t.targetDigest &&
      digest(a.changed) === digest(t.changed) &&
      digest(a.frozen) === digest(t.frozen) &&
      a.baseRevision === t.baseRevision &&
      !t.conflicts.length &&
      a.branch === gitBinding(model.ws) &&
      !gitConflicts(model.ws, t.reviewScope, p.id).length,
    'APPROVAL_STALE',
    'Target, baseline or branch changed',
    409,
  )
  if (a.governance === 'standard') ensure(!request.batchId, 'NO_BATCH', 'Standard has no batches')
  else
    ensure(!inspectStrict(model, p, t).needsFreshDesign, 'APPROVAL_STALE', 'Strict design input changed', 409)
  return a
}

import {
  asProblem,
  ensure,
  human,
  mutations,
  operations,
  parseRequest,
  Problem,
  protocolVersion,
  type Op,
  type Request,
} from '../contracts/index.ts'
import { Model, saveProposal, governanceOf, type Proposal } from './model.ts'
import { Checker } from './checks.ts'
import { acquire, operationKey, pending, hasJournal, recover, Transaction } from './storage.ts'
import { diagramPath, digest, json, read, safeJoin, type Workspace } from './paths.ts'
import { gitDiff } from './git.ts'
import { authorize, record, verifyVersion } from './policy.ts'
import { action, rebase, reviewState, writeProposal } from './proposals.ts'
import { plan } from './plan.ts'
import { closeImpl, deleteDiagram, deletionRevision, review, writeDiagram } from './reviews.ts'
import { inspectStrict, strictWrite, type Actor } from './strict.ts'
import { advanceTask, createTask, getTask, restrictTask } from './tasks.ts'
import {
  exportBundle,
  importBundle,
  listRecovery,
  migrate,
  migrationPreview,
  recoveryAction,
} from './recovery.ts'

const recoveryReads = new Set<Op>([
  'get_status',
  'recovery_list',
  'get_tree',
  'get_diagram',
  'review_list',
  'proposal_list',
  'proposal_get',
  'proposal_progress',
  'proposal_diff',
])
function receipt(ws: Workspace, id: string) {
  const raw = read(safeJoin(ws.runtime, operationKey(id)), 64 * 1024 * 1024)
  return raw ? JSON.parse(raw) : null
}
function principal(actor: Actor) {
  return actor.human ? 'user' : 'agent'
}
function list(model: Model) {
  return {
    items: [...model.proposals.values()].map((p) => ({
      id: p.id,
      title: p.meta.title,
      status: p.meta.status,
      governance: governanceOf(model, p),
      scope: p.meta.scope,
      summary: p.meta.summary,
      remaining: plan(model, p).remaining.length,
    })),
    errors: [...model.broken.values()],
  }
}
function versions(model: Model, p: Proposal) {
  const { proposalRevision, stateRevision, targetDigest, previewDigest } = plan(model, p)
  return { proposalRevision, stateRevision, targetDigest, previewDigest }
}
export class Engine {
  private readonly checker = new Checker()
  private tail: Promise<unknown> = Promise.resolve()
  private release?: () => void
  private closed = false
  constructor(
    readonly ws: Workspace,
    options: { writer?: boolean; initialize?: boolean; notify?: () => void } = {},
  ) {
    this.notify = options.notify
    if (options.writer) {
      const unlock = acquire(ws)
      try {
        if (options.initialize) {
          ensure(ws.exists || !hasJournal(ws), 'RECOVERY_REQUIRED', 'An earlier root requires recovery', 409)
          ws.init()
        }
        if (hasJournal(ws)) {
          try {
            recover(ws)
          } catch (e) {
            if (!hasJournal(ws)) throw e
          }
        }
        this.release = unlock
      } catch (e) {
        unlock()
        throw e
      }
    }
  }
  initialize() {
    ensure(this.release && !this.closed, 'READ_ONLY', 'No writer', 403)
    ensure(
      this.ws.exists || !hasJournal(this.ws),
      'RECOVERY_REQUIRED',
      'An earlier root requires recovery',
      409,
    )
    this.ws.init()
    this.notify?.()
  }
  private notify?: () => void
  async dispose() {
    this.closed = true
    await this.tail.catch(() => {})
    try {
      await this.checker.dispose()
    } finally {
      this.release?.()
      this.release = undefined
    }
  }
  // Reads and validations observe committed views. A failure must not poison the queue.
  run(op: Op, input: unknown, actor: Actor): Promise<unknown> {
    const execute = async () => {
      ensure(!this.closed, 'CLOSED', 'Service is stopping', 503)
      ensure(
        !human.has(op) || (actor.human && actor.channel !== 'mcp'),
        'HUMAN_ONLY',
        'Use the authenticated board or confirm in a terminal',
        403,
      )
      const request = parseRequest(op, input)
      const ws = this.ws
      ws.verify()
      if (!mutations.has(op)) {
        const model = new Model(ws)
        if (model.recovering)
          ensure(
            recoveryReads.has(op),
            'RECOVERY_REQUIRED',
            'Validation and execution require a committed workspace',
            409,
          )
        const value = await this.query(model, request, actor)
        if (
          [
            'diagram_check',
            'proposal_check',
            'proposal_progress',
            'proposal_get',
            'evidence_recheck',
          ].includes(op)
        ) {
          ensure(
            model.revision === new Model(ws).revision,
            'REVISION_CONFLICT',
            'Inputs changed during validation',
            409,
          )
        }
        return value
      }
      ensure(this.release, 'READ_ONLY', 'A connected writer is required', 403)
      ensure(ws.exists, 'NOT_INITIALIZED', 'Initialize .arch first', 409)
      const args = request.args
      ensure('operationId' in args, 'OPERATION_REQUIRED', 'Specify operationId')
      const id = args.operationId
      const hash = digest({ op, args, principal: principal(actor), rootInstance: ws.rootInstance })
      const makeReceipt = (value: unknown) =>
        json({ hash, rootInstance: ws.rootInstance, principal: principal(actor), value })
      const journal = pending(ws)
      if (journal) {
        ensure(
          request.op === 'recovery_action' &&
            request.args.archiveId === journal.id &&
            ['continue', 'rollback'].includes(request.args.action),
          'RECOVERY_REQUIRED',
          'Unresolved transaction ' + journal.id,
          409,
        )
        const value = { recovered: journal.id, action: request.args.action, operationId: id }
        recover(ws, request.args.action === 'rollback', { id, data: makeReceipt(value) })
        this.notify?.()
        return value
      }
      const old = receipt(ws, id)
      if (old) {
        ensure(old.hash === hash, 'OPERATION_CONFLICT', 'Operation ID already used for different input', 409)
        return old.value
      }
      const model = new Model(ws)
      if (op !== 'migration_apply' && op !== 'recovery_action') model.assertWritable()
      const task = restrictTask(model, request)
      const tx = new Transaction(ws)
      const rawResult = await this.mutate(model, tx, request, actor)
      if (tx.changes.size === 0 && ['recovery_action', 'proposal_import'].includes(op)) return rawResult
      const updated = new Model(ws)
      ensure(updated.revision === model.revision, 'REVISION_CONFLICT', 'Inputs changed during operation', 409)
      updated.preview(tx)
      if (task) advanceTask(updated, tx, task, request)
      const next: Record<string, unknown> = {}
      if ('path' in args && args.path && args.path.endsWith('.mmd')) {
        const inCandidate =
          op === 'diagram_write' && 'intent' in args ? args.intent === 'candidate' : op !== 'diagram_delete'
        const id = inCandidate && 'proposalId' in args ? args.proposalId : null
        next.revision = updated.view(id).revision(args.path)
      }
      const proposal =
        'proposalId' in args && args.proposalId ? updated.proposals.get(args.proposalId) : updated.active[0]
      if (proposal) {
        Object.assign(next, versions(updated, proposal))
        if (proposal.life.approval && plan(updated, proposal).remaining.length === 0) {
          const { status } = await reviewState(updated, proposal, this.checker)
          next.phase = status.phase
          next.blockers = status.blockers
        }
      }
      const value = { ...rawResult, operationId: id, next }
      ensure(
        new Model(ws).revision === model.revision,
        'REVISION_CONFLICT',
        'Inputs changed while writing',
        409,
      )
      tx.set(operationKey(id), makeReceipt(value), 'runtime', null)
      tx.commit(id)
      this.notify?.()
      return value
    }
    const result = this.tail.then(execute, execute).catch((e) => {
      throw asProblem(e)
    })
    this.tail = result
    return result
  }

  private async query(model: Model, req: Request, actor: Actor) {
    const { op, args } = req
    switch (op) {
      case 'get_status':
        return {
          protocolVersion,
          archRootId: model.ws.archRootId,
          projectRoot: model.ws.projectRoot,
          initialized: model.ws.exists,
          governance: model.governance,
          configError: model.configError,
          revision: model.revision,
          operations: operations.filter(
            (o) =>
              (actor.human || !human.has(o)) &&
              (!!this.release || !mutations.has(o)) &&
              (!model.recovering || recoveryReads.has(o) || o === 'recovery_action'),
          ),
          mcpInstanceId: actor.mcpInstanceId,
          recoveryRequired: !!model.blocked,
          transactionPending: model.recovering,
          ...list(model),
        }
      case 'get_tree': {
        const view = model.view(args.proposalId)
        return {
          diagrams: view.tree(),
          revision: model.revision,
          errors: model.errors,
          proposalId: args.proposalId ?? null,
          deleted: view.proposal?.meta.deletedDiagrams ?? [],
          deletedOpen: Object.fromEntries(
            (view.proposal?.meta.deletedDiagrams ?? []).map((path) => [path, view.summary(path).open]),
          ),
          ...(view.proposal ? versions(model, view.proposal) : {}),
        }
      }
      case 'get_diagram': {
        const view = model.view(args.proposalId),
          p = view.proposal
        if (p?.manifest.modes[diagramPath(args.path)] === 'delete')
          return {
            path: args.path,
            deleted: true,
            proposalId: p.id,
            links: [],
            anchors: [],
            issues: [],
            source: 'delete',
            revision: deletionRevision(model, p, args.path),
            reviews: view.threads(args.path),
            previous: model.formal.get(args.path)?.body ?? p.base.get(args.path),
            ...versions(model, p),
          }
        return { ...view.get(args.path), ...(p ? versions(model, p) : {}) }
      }
      case 'get_diff': {
        if (args.path) diagramPath(args.path)
        if (!args.proposalId)
          return gitDiff(model.ws, new Map([...model.formal].map(([key, d]) => [key, d.body])), args.path)
        const view = model.view(args.proposalId)
        return args.path ? view.compare(args.path) : plan(model, view.proposal!)
      }
      case 'review_list': {
        const view = model.view(args.proposalId)
        const paths = args.path
          ? [diagramPath(args.path)]
          : [...new Set([...view.paths, ...(view.proposal?.meta.deletedDiagrams ?? [])])]
        return paths.flatMap((path) => view.threads(path).filter((t) => !args.open || t.status === 'open'))
      }
      case 'proposal_list':
        return list(model)
      case 'proposal_get':
      case 'proposal_progress':
        return (await reviewState(model, model.proposal(args.proposalId), this.checker)).status
      case 'proposal_diff':
      case 'proposal_rebase_preview': {
        const p = model.proposal(args.proposalId)
        return {
          ...plan(model, p),
          meta: p.meta,
          ...(op === 'proposal_rebase_preview'
            ? {
                threeWay: plan(model, p).reviewScope.map((path) => ({
                  path,
                  base: p.base.get(path) ?? null,
                  current: model.formal.get(path)?.body ?? null,
                  target: model.view(p.id).entries.get(path)?.body ?? null,
                })),
              }
            : {}),
        }
      }
      case 'proposal_check':
      case 'diagram_check': {
        if (op === 'diagram_check' && args.allProposals) {
          ensure(!args.proposalId && !args.paths, 'INVALID_VIEW', 'Choose all proposals or a single view')
          const reports = []
          for (const p of model.proposals.values()) reports.push(await this.checker.check(model.view(p.id)))
          return {
            reports,
            errors: [...model.broken.values()],
            passed: !!reports.length && !model.broken.size && reports.every((r) => r.passed),
          }
        }
        const view = model.view(args.proposalId)
        if (view.proposal && !args.paths) {
          const { status } = await reviewState(model, view.proposal, this.checker)
          return {
            target: status.targetCheck,
            formal: status.formalCheck,
            emptyDeletion: status.emptyDeletion,
            ...(status.emptyDeletion ? { deletedDiagrams: status.meta.deletedDiagrams } : {}),
            phase: status.phase,
            blockers: status.blockers,
            passed: status.checksPassed,
            readyForArchive: status.available.includes('archive'),
          }
        }
        return this.checker.check(view, args.paths)
      }
      case 'task_check':
      case 'task_get':
        return getTask(model, args.taskId)
      case 'operation_get': {
        ensure(
          !hasJournal(model.ws),
          'RECOVERY_REQUIRED',
          'Resolve the pending transaction before checking results',
          409,
        )
        const r = receipt(model.ws, args.operationId)
        ensure(
          r && r.rootInstance === model.ws.rootInstance && (actor.human || r.principal === principal(actor)),
          'NOT_FOUND',
          'No matching operation',
          404,
        )
        return r.value
      }
      case 'test_list':
      case 'evidence_list':
      case 'evidence_recheck': {
        const p = model.proposal(args.proposalId)
        ensure(governanceOf(model, p) === 'strict', 'STRICT_ONLY', 'Not a strict proposal', 409)
        if (op === 'test_list') return p.strict.tests
        return { ...inspectStrict(model, p, plan(model, p)), records: p.strict }
      }
      case 'recovery_list':
        return listRecovery(model)
      case 'migration_preview':
        return migrationPreview(model, args.proposalId)
      case 'proposal_export':
      case 'archive_export':
        return exportBundle(model, args)
      default:
        throw new Problem('UNKNOWN_OPERATION', 'Unknown read')
    }
  }

  private async mutate(model: Model, tx: Transaction, req: Request, actor: Actor) {
    const { op, args } = req
    switch (op) {
      case 'diagram_write':
        return writeDiagram(model, tx, args, actor)
      case 'diagram_delete':
        return deleteDiagram(model, tx, args, actor)
      case 'review_add':
      case 'review_reply':
      case 'review_resolve':
      case 'review_reopen':
      case 'review_delete':
      case 'review_clear_resolved':
      case 'review_transfer':
        return review(model, tx, req, actor)
      case 'proposal_write':
        return writeProposal(model, tx, args, actor)
      case 'proposal_decide': {
        const p = model.proposal(args.proposalId)
        verifyVersion(plan(model, p), args)
        ensure(!p.life.approval, 'APPROVED', 'Approved decisions are frozen', 409)
        const decision = p.meta.edgeDecisions.find((d) => d.id === args.decisionId)
        ensure(decision, 'NOT_FOUND', 'Unknown decision', 404)
        record(p, 'decision', actor, {
          decisionId: decision.id,
          prior: { ...decision },
          verdict: args.verdict,
          reason: args.reason,
        })
        if (args.verdict === 'remove')
          p.meta.edgeDecisions = p.meta.edgeDecisions.filter((item) => item !== decision)
        else {
          decision.verdict = args.verdict
          decision.reason = args.reason
        }
        saveProposal(tx, p)
        return { ...decision, verdict: args.verdict }
      }
      case 'proposal_rebase':
        return rebase(model, tx, args, actor)
      case 'proposal_action':
        return action(model, tx, args, actor, this.checker)
      case 'task_create':
        return createTask(model, tx, args)
      case 'task_revoke':
        tx.set(args.taskId + '.json', null, 'tasks')
        return { revoked: args.taskId }
      case 'batch_start':
      case 'batch_complete':
      case 'batch_fail':
      case 'test_record':
      case 'evidence_submit': {
        const p = model.proposal(args.proposalId),
          t = plan(model, p)
        verifyVersion(t, args)
        if (op !== 'evidence_submit') authorize(model, p, t, args)
        else if (args.stage === 'implementation')
          ensure(
            (await reviewState(model, p, this.checker)).status.phase === 'Reviewing',
            'NOT_READY',
            'Proposal is not ready for final review',
            409,
          )
        const value = strictWrite(model, p, t, req, actor, tx)
        if (value.closeImpl) closeImpl(model, tx, p, t)
        saveProposal(tx, p)
        return value
      }
      case 'migration_apply':
        return migrate(model, tx, args, actor)
      case 'proposal_import':
        return importBundle(model, tx, args, actor)
      case 'recovery_action':
        return recoveryAction(model, tx, args, actor)
      default:
        throw new Problem('UNKNOWN_OPERATION', 'Unknown mutation')
    }
  }
}

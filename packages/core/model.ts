import { readdirSync } from 'node:fs'
import yaml from 'js-yaml'
import { z } from 'zod'
import { governance, proposalMeta, ensure, type Governance, type ProposalMeta } from '../contracts/index.ts'
import {
  diagramPath,
  digest,
  files,
  inScope,
  json,
  message,
  probe,
  proposalId,
  read,
  safeJoin,
  sourcePath,
  sha,
  validPath,
  type Workspace,
} from './paths.ts'
import { diff, links, parseDiagram, threadSchema, unbound, anchors, type Thread } from './diagrams.ts'
import { inferDiagramKind } from '../../src/types.ts'
import { pending, type Transaction } from './storage.ts'
import { strictSchema, identitySchema, type StrictData } from './strict.ts'

export type Diagram = ReturnType<typeof parseDiagram> & { raw: string }
export type FileSet = Map<string, Diagram>
const manifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    scope: z.array(z.string()),
    baseRevision: z.string(),
    base: z.record(z.string(), z.string()),
    modes: z.record(z.string(), z.enum(['replace', 'create', 'delete'])),
    branch: z.string().nullable(),
    head: z.string().nullable(),
  })
  .passthrough()
export type Manifest = z.infer<typeof manifestSchema>
const holder = z.object({
  path: z.string(),
  ownerProposalId: z.string().nullable(),
  reviewId: z.string(),
  targets: z.array(z.string()),
})
const approvalSchema = z
  .object({
    governance,
    rootInstance: z.string(),
    targetDigest: z.string(),
    frozen: z.record(z.string(), z.string().nullable()),
    authorized: z.string().nullable(),
    generation: z.number().int(),
    paused: z.boolean(),
    approvedAt: z.string(),
    progress: z.record(z.string(), z.string().nullable()),
    branch: z.string().nullable(),
    changed: z.array(z.string()),
    reviewScope: z.array(z.string()),
    deletionReviews: z.record(z.string(), z.array(threadSchema)).optional(),
    workItems: z.array(z.object({ id: z.string(), origin: holder, movedTo: holder.optional() })).optional(),
    baseRevision: z.string(),
  })
  .passthrough()
const stateSchema = z
  .object({
    schemaVersion: z.literal(1),
    approval: approvalSchema.optional(),
    designers: z.array(identitySchema),
    history: z.array(z.record(z.string(), z.unknown())),
  })
  .passthrough()
export type Life = z.infer<typeof stateSchema>
export type Approval = NonNullable<Life['approval']>
const discussions = z
  .object({ schemaVersion: z.literal(1), threads: z.record(z.string(), z.array(threadSchema)) })
  .passthrough()
export type Proposal = {
  id: string
  meta: ProposalMeta
  life: Life
  manifest: Manifest
  base: Map<string, string>
  overrides: FileSet
  discussions: z.infer<typeof discussions>
  raw: Map<string, string>
  strict: StrictData
}
export function asDiagram(raw: string): Diagram {
  return { ...parseDiagram(raw), raw }
}
export function parseYaml(source: string) {
  ensure(source.length <= 262144, 'META_INVALID', 'Metadata too large', 422)
  let nodes = 0,
    depth = 0
  const result = yaml.load(source, {
    schema: yaml.JSON_SCHEMA,
    listener: (event) => {
      depth += event === 'open' ? 1 : -1
      ensure(++nodes < 30000 && depth < 40, 'META_INVALID', 'Metadata nesting or item limit exceeded', 422)
    },
    maxDepth: 40,
  } as yaml.LoadOptions)
  const seen = new WeakSet<object>()
  function check(value: unknown) {
    if (!value || typeof value !== 'object') return
    ensure(!seen.has(value), 'META_INVALID', 'Repeated YAML aliases are not supported', 422)
    seen.add(value)
    Object.values(value).forEach(check)
  }
  check(result)
  return result
}
export function checkMeta(meta: ProposalMeta) {
  ensure(
    meta.schemaVersion === undefined || meta.schemaVersion === 1,
    'UNKNOWN_VERSION',
    'Unsupported proposal.yml version',
    409,
  )
  meta.scope.forEach((key) => {
    if (key !== '.') validPath(key)
  })
  meta.deletedDiagrams.forEach((path) => {
    diagramPath(path)
    ensure(inScope(path, meta.scope), 'SCOPE_VIOLATION', 'Deletion outside proposal: ' + path, 422)
  })
  for (const path of Object.values(meta.sourceScope).flat()) if (path !== '.') sourcePath(path)
  for (const decision of meta.edgeDecisions) diagramPath(decision.diagram)
  for (const list of [meta.edgeDecisions, meta.tests])
    ensure(new Set(list.map((x) => x.id)).size === list.length, 'META_INVALID', 'Duplicate metadata id', 422)
}
export function governanceOf(model: Model, p: Proposal): Governance {
  return (
    p.life.approval?.governance ??
    (model.governance === 'strict' || p.meta.governance === 'strict' ? 'strict' : 'standard')
  )
}
export function loadRaw(root: string) {
  return new Map(
    files(root, { hidden: true })
      .filter((p) => !p.split('/').some((s) => s.startsWith('.arch-tmp-')))
      .map((p) => [p, read(safeJoin(root, p))!]),
  )
}
function loadProposal(name: string, raw: Map<string, string>): Proposal {
  const get = (key: string) => {
    ensure(raw.has(key), 'MIGRATION_REQUIRED', 'Missing ' + key + ' in ' + name, 422)
    return raw.get(key)!
  }
  const meta = proposalMeta.parse(parseYaml(get('proposal.yml')))
  checkMeta(meta)
  const life = stateSchema.parse(JSON.parse(get('.lifecycle.json')))
  const manifest = manifestSchema.parse(JSON.parse(get('.manifest.json')))
  const reviews = discussions.parse(JSON.parse(get('.reviews.json')))
  ensure(
    (meta.status === 'approved') === !!life.approval,
    'RECOVERY_REQUIRED',
    'Lifecycle status mismatch',
    409,
  )
  ensure(digest(meta.scope) === digest(manifest.scope), 'SCOPE_CHANGED', 'Use rebase to change scope', 409)
  const base = new Map<string, string>(),
    overrides: FileSet = new Map()
  for (const [path, source] of raw) {
    if (path.startsWith('.base/')) {
      const name = diagramPath(path.slice(6))
      base.set(name, source)
    } else if (path.endsWith('.mmd') && !path.startsWith('.')) {
      diagramPath(path)
      ensure(
        ['create', 'replace'].includes(manifest.modes[path]),
        'UNDECLARED_OVERLAY',
        'Undeclared override ' + path,
        422,
      )
      const d = asDiagram(source)
      ensure(
        !d.threads.length && !d.issues.length,
        'INVALID_OVERLAY',
        'Candidate reviews belong in .reviews.json',
        422,
      )
      overrides.set(path, d)
    }
  }
  const actual = baseHashes(base)
  ensure(
    manifest.baseRevision === digest(manifest.base) && digest(actual) === digest(manifest.base),
    'INVALID_BASE',
    'Proposal base changed',
    409,
  )
  const deleted = []
  for (const [path, mode] of Object.entries(manifest.modes)) {
    diagramPath(path)
    ensure(
      inScope(path, meta.scope) &&
        base.has(path) === (mode !== 'create') &&
        overrides.has(path) === (mode !== 'delete'),
      'INVALID_OVERLAY',
      'Inconsistent overlay or scope: ' + path,
      422,
    )
    if (mode === 'delete') deleted.push(path)
  }
  ensure(
    digest(deleted.sort()) === digest([...meta.deletedDiagrams].sort()),
    'INVALID_OVERLAY',
    'Deletion set differs from proposal',
    422,
  )
  for (const [path, list] of Object.entries(reviews.threads)) {
    diagramPath(path)
    ensure(
      new Set(list.map((t) => t.id)).size === list.length,
      'DUPLICATE_ID',
      'Repeated candidate review id',
      422,
    )
  }
  const strict: StrictData = raw.has('.evidence/records.json')
    ? strictSchema.parse(JSON.parse(raw.get('.evidence/records.json')!))
    : { schemaVersion: 1, batches: [], tests: [], reports: [] }
  ensure(
    strict.batches.filter((b) => b.state === 'active').length <= 1 &&
      strict.reports.every((r) => r.proposalId === name) &&
      strict.tests.every((r) => r.proposalId === name && strict.batches.some((b) => b.id === r.batchId)),
    'EVIDENCE_INVALID',
    'Inconsistent strict records',
    422,
  )
  return { id: name, meta, life, manifest, discussions: reviews, base, overrides, raw, strict }
}
export function candidateDirectory(ws: Workspace, name: string) {
  return safeJoin(ws.archRoot, '.evolve/' + proposalId(name))
}
// Only the lifecycle may be reconstructed for a draft recovery. The original
// remains in the archive and no former authorization or test verdict is reused.
export function draftFromBackup(name: string, raw: Map<string, string>) {
  const copy = new Map(raw)
  const meta = proposalMeta.parse(parseYaml(raw.get('proposal.yml')!))
  copy.set('proposal.yml', json({ ...meta, status: 'draft' }))
  copy.set('.lifecycle.json', json({ schemaVersion: 1, designers: [], history: [] }))
  copy.delete('.evidence/records.json')
  return loadProposal(name, copy)
}
const records = ['.manifest.json', '.lifecycle.json', '.reviews.json', '.evidence/records.json']
function diagnose(id: string, raw: Map<string, string> | undefined, error: unknown): Broken {
  const broken: Broken = {
    id,
    message: message(error),
    blocked: true,
    kind: 'damaged',
    isolatable: !!raw?.size,
  }
  if (!raw) return broken
  for (const file of ['proposal.yml', ...records]) {
    if (!raw.has(file)) continue
    try {
      const source = raw.get(file)!
      const version = (file === 'proposal.yml' ? parseYaml(source) : JSON.parse(source))?.schemaVersion
      if (version !== undefined && version !== 1)
        return {
          ...broken,
          kind: 'unknown-version',
          message: 'Unsupported schemaVersion in ' + file,
          isolatable: false,
        }
    } catch {
      /* Report parse errors as damaged, never as an eligible migration. */
    }
  }
  if (!raw.has('proposal.yml')) return { ...broken, kind: 'missing' }
  if (!raw.has('.manifest.json') && !raw.has('.reviews.json') && !raw.has('.evidence/records.json')) {
    // DSH stores the active phase outside proposal.yml and has no schemaVersion.
    try {
      const meta = parseYaml(raw.get('proposal.yml')!)
      const life = raw.has('.lifecycle.json') ? JSON.parse(raw.get('.lifecycle.json')!) : undefined
      if (
        meta &&
        typeof meta === 'object' &&
        !Array.isArray(meta) &&
        !Object.hasOwn(meta, 'schemaVersion') &&
        (life === undefined ||
          (life && !Object.hasOwn(life, 'schemaVersion') && ['approved', 'converging'].includes(life.phase)))
      ) {
        return { ...broken, kind: 'legacy', isolatable: false, legacyStatus: life?.phase }
      }
    } catch {
      return broken
    }
  }
  if (records.slice(0, 3).some((f) => !raw.has(f))) return { ...broken, kind: 'missing' }
  try {
    const meta = proposalMeta.parse(parseYaml(raw.get('proposal.yml')!))
    const state = stateSchema.parse(JSON.parse(raw.get('.lifecycle.json')!))
    manifestSchema.parse(JSON.parse(raw.get('.manifest.json')!))
    discussions.parse(JSON.parse(raw.get('.reviews.json')!))
    if (raw.has('.evidence/records.json')) strictSchema.parse(JSON.parse(raw.get('.evidence/records.json')!))
    broken.blocked = meta.status !== 'draft' || !!state.approval
  } catch {}
  return broken
}
export interface Broken {
  kind: 'missing' | 'damaged' | 'legacy' | 'unknown-version'
  isolatable?: boolean
  legacyStatus?: string
  id: string
  message: string
  blocked: boolean
}
export class Model {
  readonly formal: FileSet = new Map()
  readonly proposals = new Map<string, Proposal>()
  readonly broken = new Map<string, Broken>()
  readonly governance: Governance
  readonly configError?: string
  readonly revision: string
  readonly recovering: boolean
  readonly errors: Record<string, string> = Object.create(null)
  constructor(readonly ws: Workspace) {
    ws.verify()
    // Replay only the before-images in memory. A half-deleted candidate may
    // not even have a directory left on disk. Never apply writes on a read.
    const before = new Map<string, string | null>()
    const drafts = new Map<string, Map<string, string | null>>()
    const damagedInputs: string[] = []
    try {
      const journal = pending(ws)
      this.recovering = !!journal
      for (const change of journal?.changes ?? []) {
        if (change.zone !== 'archRoot') continue
        if (!change.key.startsWith('.evolve/')) before.set(change.key, change.before)
        else {
          const [, id, ...parts] = change.key.split('/')
          const entries = drafts.get(id) ?? new Map<string, string | null>()
          entries.set(parts.join('/'), change.before)
          drafts.set(id, entries)
        }
      }
    } catch {
      this.recovering = true
    }
    let config: string | null = null
    this.governance = 'standard'
    try {
      config = read(safeJoin(ws.archRoot, 'config.yml'))
      if (config)
        this.governance = z
          .object({ schemaVersion: z.literal(1).optional(), governance: governance.default('standard') })
          .parse(parseYaml(config)).governance
    } catch (e) {
      this.configError = message(e)
    }
    const onDisk = files(ws.archRoot, {
      onError: (path, error) => {
        this.errors[path] = message(error)
      },
    }).filter((p) => p.endsWith('.mmd'))
    for (const path of new Set([...onDisk, ...before.keys()])) {
      try {
        diagramPath(path)
        const raw = before.has(path) ? before.get(path) : read(safeJoin(ws.archRoot, path))
        if (raw !== null && raw !== undefined) this.formal.set(path, asDiagram(raw))
      } catch (error) {
        this.errors[path] = message(error)
      }
    }
    try {
      const evolve = safeJoin(ws.archRoot, '.evolve')
      const names = probe(evolve)
        ? readdirSync(evolve, { withFileTypes: true })
            .filter((e) => e.isDirectory() || e.isSymbolicLink())
            .map((e) => e.name)
        : []
      for (const name of new Set([...names, ...drafts.keys()])) {
        let raw: Map<string, string> | undefined
        try {
          raw = loadRaw(candidateDirectory(ws, name))
          for (const [path, old] of drafts.get(name) ?? []) {
            if (old === null) raw.delete(path)
            else raw.set(path, old)
          }
          if (drafts.has(name) && !raw.size) continue
          const p = loadProposal(name, raw)
          ensure(
            !p.life.approval || p.life.approval.rootInstance === ws.rootInstance,
            'ROOT_CHANGED',
            'Approval belongs to another physical workspace',
            409,
          )
          this.proposals.set(name, p)
        } catch (e) {
          if (raw) damagedInputs.push(digest([name, ...raw]))
          this.broken.set(name, diagnose(name, raw, e))
        }
      }
    } catch (e) {
      this.broken.set('.evolve', { id: '.evolve', message: message(e), blocked: true, kind: 'damaged' })
    }
    this.revision = digest([
      this.recovering,
      config,
      this.configError,
      [...this.formal].map(([k, d]) => [k, d.raw]),
      this.errors,
      [...this.proposals].map(([k, p]) => [k, [...p.raw]]),
      [...this.broken],
      damagedInputs,
    ])
  }
  // Apply the write set to a fresh snapshot before committing. This keeps revisions,
  // task successors and operation receipts in the same recovery journal.
  preview(tx: Transaction) {
    const activeBefore = this.active.length
    const drafts = new Map<string, Map<string, string>>()
    for (const { zone, key, after } of tx.changes.values()) {
      if (zone !== 'archRoot') continue
      if (key.startsWith('.evolve/')) {
        const [, id, ...segments] = key.split('/')
        let raw = drafts.get(id)
        if (!raw) {
          raw = new Map(
            this.proposals.get(id)?.raw ??
              (this.broken.has(id) ? loadRaw(candidateDirectory(this.ws, id)) : []),
          )
          drafts.set(id, raw)
        }
        const path = segments.join('/')
        if (after === null) raw.delete(path)
        else raw.set(path, after)
      } else if (key.endsWith('.mmd')) {
        if (after === null) this.formal.delete(key)
        else this.formal.set(key, asDiagram(after))
      }
    }
    for (const [id, raw] of drafts) {
      this.broken.delete(id)
      if (raw.size) this.proposals.set(id, loadProposal(id, raw))
      else this.proposals.delete(id)
    }
    ensure(
      this.active.length <= 1 || this.active.length < activeBefore,
      'MULTIPLE_APPROVED',
      'An approved proposal already exists',
      409,
    )
    return this
  }
  proposal(id: string) {
    const p = this.proposals.get(proposalId(id))
    ensure(
      p,
      'CANDIDATE_INVALID',
      this.broken.get(id)?.message ?? 'No proposal: ' + id,
      this.broken.has(id) ? 422 : 404,
    )
    return p
  }
  get active() {
    return [...this.proposals.values()].filter((p) => !!p.life.approval)
  }
  get blocked() {
    return (
      this.recovering ||
      this.configError ||
      this.active.length > 1 ||
      [...this.broken.values()].some((b) => b.blocked)
    )
  }
  assertWritable() {
    ensure(
      !this.blocked,
      'RECOVERY_REQUIRED',
      this.configError || 'Resolve damaged or conflicting active proposals before writing',
      409,
    )
    this.ws.verify()
  }
  view(id?: string | null) {
    return new View(this, id ? this.proposal(id) : undefined)
  }
}
export function closure(views: FileSet[], seeds: string[]) {
  const edges = new Map<string, Set<string>>()
  function edge(a: string, b: string) {
    if (!edges.has(a)) edges.set(a, new Set())
    edges.get(a)!.add(b)
  }
  for (const entries of views) {
    const available = new Set(entries.keys())
    for (const [path, doc] of entries) {
      for (const l of links(path, doc.body, available)) {
        if (l.target) {
          edge(path, l.target)
          edge(l.target, path)
        }
      }
    }
  }
  const seen = new Set(seeds)
  for (const path of seen) for (const other of edges.get(path) ?? []) seen.add(other)
  return [...seen].sort()
}
export function preservedBase(formal: FileSet, scope: string[], candidate?: FileSet) {
  const inside = [...new Set([...formal.keys(), ...(candidate?.keys() ?? [])])].filter((key) =>
    inScope(key, scope),
  )
  const review = closure(candidate ? [formal, candidate] : [formal], inside)
  return new Map(review.filter((key) => formal.has(key)).map((path) => [path, formal.get(path)!.body]))
}
export function baseHashes(base: Map<string, string>) {
  return Object.fromEntries([...base].map(([k, v]) => [k, sha(v)]))
}
export function saveProposal(tx: Transaction, p: Proposal) {
  const put = (key: string, value: string | null) =>
    tx.set('.evolve/' + p.id + '/' + key, value, 'archRoot', p.raw.get(key) ?? null)
  put('proposal.yml', yaml.dump(p.meta, { noRefs: true, lineWidth: 120 }))
  put('.manifest.json', json(p.manifest))
  put('.lifecycle.json', json(p.life))
  put('.reviews.json', json(p.discussions))
  if (p.strict.batches.length || p.strict.reports.length || p.strict.tests.length)
    put('.evidence/records.json', json(p.strict))
  for (const [key, body] of p.base) if (body !== p.raw.get('.base/' + key)) put('.base/' + key, body)
  for (const [key, d] of p.overrides) if (d.raw !== p.raw.get(key)) put(key, d.raw)
  for (const key of p.raw.keys()) {
    if (key.startsWith('.base/') && !p.base.has(key.slice(6))) put(key, null)
    if (!key.startsWith('.') && key.endsWith('.mmd') && !p.overrides.has(key)) put(key, null)
  }
}

export class View {
  readonly entries: FileSet
  readonly paths: Set<string>
  constructor(
    readonly model: Model,
    readonly proposal?: Proposal,
  ) {
    this.entries = new Map(model.formal)
    if (proposal) {
      for (const [key, d] of proposal.overrides) this.entries.set(key, d)
      for (const path of proposal.meta.deletedDiagrams) this.entries.delete(path)
    }
    this.paths = new Set(this.entries.keys())
  }
  threads(path: string) {
    const p = this.proposal
    const map = anchors(this.entries.get(path)?.body ?? '')
    const owned = (items: Thread[], ownerProposalId: string | null) =>
      items.map((t) => ({
        ...t,
        path,
        ownerProposalId,
        threadDigest: digest([this.model.ws.archRootId, ownerProposalId, path, t]),
        unbound: unbound(t, map),
      }))
    return [
      ...owned(
        this.model.formal.get(path)?.threads ??
          (p?.life.approval?.progress[path] !== null
            ? p?.life.approval?.deletionReviews?.[path]
            : undefined) ??
          [],
        null,
      ),
      ...owned(p?.discussions.threads[path] ?? [], p?.id ?? null),
    ]
  }
  source(path: string) {
    if (!this.proposal) return 'formal'
    return (
      this.proposal.manifest.modes[path] ??
      (this.proposal.discussions.threads[path]?.length ? 'annotation-only' : 'inherit')
    )
  }
  revision(path: string) {
    const entry = this.entries.get(path)
    if (!entry) return null
    return digest([
      this.model.ws.archRootId,
      this.proposal?.id ?? null,
      path,
      this.source(path),
      entry.raw,
      this.threads(path),
    ])
  }
  get(path: string) {
    const d = this.entries.get(diagramPath(path))
    ensure(d, 'NOT_FOUND', 'Diagram not found in selected view: ' + path, 404)
    const keys = anchors(d.body)
    return {
      ...this.summary(path),
      body: d.body,
      reviews: this.threads(path),
      links: links(path, d.body, this.paths),
      anchors: [...keys.keys()],
      stepDigests: Object.fromEntries(
        [...keys].filter(([key]) => key.startsWith('#')).map(([key, value]) => [key, digest(value)]),
      ),
      issues: d.issues,
      bodyDigest: d.bodyDigest,
      sourceRevision: this.proposal ? this.model.view().revision(path) : undefined,
    }
  }
  summary(path: string) {
    return {
      path,
      kind: inferDiagramKind(path),
      source: this.source(path),
      proposalId: this.proposal?.id ?? null,
      revision: this.revision(path),
      open: this.threads(path).filter((t) => t.status === 'open').length,
    }
  }
  tree() {
    return [...this.paths].sort().map((path) => this.summary(path))
  }
  compare(path: string) {
    const c = this.model.formal.get(path),
      t = this.entries.get(path)
    ensure(c || t, 'NOT_FOUND', 'Missing diagram ' + path, 404)
    return {
      path,
      base: c?.body ?? null,
      current: t?.body ?? null,
      ...diff(c?.body ?? null, t?.body ?? null, 'formal'),
    }
  }
}

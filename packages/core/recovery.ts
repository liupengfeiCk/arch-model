import { existsSync, readdirSync } from 'node:fs'
import { z } from 'zod'
import { ensure, id, proposalMeta, type Args } from '../contracts/index.ts'
import {
  asDiagram,
  checkMeta,
  loadRaw,
  draftFromBackup,
  parseYaml,
  candidateDirectory,
  baseHashes,
  saveProposal,
  type Model,
  type Proposal,
} from './model.ts'
import {
  diagramPath,
  digest,
  inScope,
  json,
  message,
  proposalId,
  read,
  safeJoin,
  sha,
  uid,
  type Workspace,
} from './paths.ts'
import { head } from './git.ts'
import { fresh, record } from './policy.ts'
import { plan } from './plan.ts'
import { bodyOnly, links, threadSchema, mintId } from './diagrams.ts'
import { inspectJournal, type Transaction } from './storage.ts'
import { inspectStrict, interruptBatch, type Actor } from './strict.ts'

type Contents = { base: Record<string, string>; overrides: Record<string, string> }
function fileDigests(data: Contents) {
  return Object.fromEntries(
    (['base', 'overrides'] as const).flatMap((section) =>
      Object.entries(data[section]).map(([path, content]) => [section + '/' + path, sha(content)]),
    ),
  )
}
// Match just the endpoint, leaving query values and the rest of the line for inspection.
const httpRoute =
  /\b(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)[ \t]+\/(?!Users\/)[\w-]+(?:\/[\w-]+)+\/?(?=$|[?#\s"'`<>,;)\]}，。；])/g
// A verb-less route can start a message or a node label such as Feed["/home/feed"].
// Quotes or brackets in a query value alone do not identify a node.
const shortDiagramRoute = /(^|[\p{L}\w-][[(]["']?)\/(?:home|private|tmp)\/[\w-]+(?=$|[?#\s"')\]])/gu
function containsLocalPath(text: string, diagram: boolean) {
  const sequence = diagram && /^\s*sequenceDiagram\b/m.test(text)
  return text.split(/\r?\n/).some((line) => {
    // In a message such as Client->>S:/api the colon belongs to the receiver.
    const message =
      sequence && /^\s*[\p{L}\w.-]+\s*(?:<<)?--?(?:>>?|x|\))[-+]?\s*[\p{L}\w.-]+\s*:\s*(.*)$/u.exec(line)
    const content = message ? message[1] : line
    if (/\b[A-Za-z]:[\\/]|\\\\[^\\]+\\/.test(content)) return true
    const scan = diagram ? content.replace(shortDiagramRoute, '$1') : content
    return /(?:^|[\s="'`([,:，：])\/(?:Users|home|var|opt|mnt|private|tmp)\//.test(
      scan.replace(httpRoute, ''),
    )
  })
}
function validateSharing(value: Contents) {
  function visit(data: unknown, diagram = false) {
    if (typeof data === 'string') {
      ensure(
        !containsLocalPath(data, diagram) &&
          !/\bBearer\s+\S+|sk-[A-Za-z0-9_-]{16,}|-----BEGIN [^-\n]*PRIVATE KEY-----/i.test(data),
        'SENSITIVE_DATA',
        'Remove local paths or credentials before sharing this proposal',
        422,
      )
    } else if (data && typeof data === 'object') {
      for (const [key, v] of Object.entries(data)) {
        ensure(
          !/(?:password|secret|credential|(?:api[_-]?key|authorization|session|token)(?:id)?)$/i.test(key),
          'SENSITIVE_DATA',
          'Remove private fields before sharing: ' + key,
          422,
        )
        visit(v, data === value.base || data === value.overrides)
      }
    }
  }
  visit(value)
}
function portable(p: Proposal) {
  // Only proposal assets are portable. Sessions, authorizations, raw logs and runtime files stay local.
  const payload = {
    version: 1,
    source: p.id,
    meta: { ...p.meta, status: 'draft' },
    reviews: p.discussions.threads,
    base: Object.fromEntries(p.base),
    overrides: Object.fromEntries([...p.overrides].map(([k, v]) => [k, v.body])),
    decisions: p.life.history
      .filter((h) => h.type === 'decision')
      .map((h) => ({ id: h.decisionId, reason: h.reason })),
  }
  const evidence = p.strict.reports.map(({ stage, verdict, reviewedAt, summary }) => ({
    stage,
    verdict,
    reviewedAt,
    summary,
  }))
  const data = { ...payload, evidence, files: fileDigests(payload) }
  return { ...data, digest: digest(data) }
}
export function seal(
  model: Model,
  tx: Transaction,
  p: Proposal,
  terminal: 'Archived' | 'Aborted' | 'Discarded' | 'Superseded',
  result: unknown,
) {
  const archiveId = uid()
  const key = p.id + '-' + archiveId + '/archive.json'
  let commit: string | null = null
  try {
    commit = head(model.ws)
  } catch {
    /* Git attribution may be unavailable outside a checkout. */
  }
  const archive = {
    schemaVersion: 1,
    archiveId,
    proposalId: p.id,
    terminal,
    date: new Date().toISOString(),
    head: commit,
    result,
    life: p.life,
    files: Object.fromEntries(p.raw),
    hashes: Object.fromEntries([...p.raw].map(([path, content]) => [path, sha(content)])),
    bundle: portable(p),
    formal: Object.fromEntries(
      plan(model, p).reviewScope.map((path) => [path, model.formal.get(path)?.raw ?? null]),
    ),
  }
  // Transaction writes and rereads this entry before removing any active material.
  tx.set(key, json({ archive, checksum: digest(archive) }), 'archives', null)
  for (const [path, raw] of p.raw) tx.set('.evolve/' + p.id + '/' + path, null, 'archRoot', raw)
  return { archiveId, proposalId: p.id, terminal }
}
function archives(ws: Workspace) {
  if (!existsSync(ws.archives)) return []
  return readdirSync(ws.archives, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.isSymbolicLink())
    .map((e) => e.name)
}
function getArchive(ws: Workspace, folder: string) {
  const key = folder + '/archive.json'
  const raw = read(safeJoin(ws.archives, key), 64 * 1024 * 1024)
  ensure(raw, 'NOT_FOUND', 'Archive not found', 404)
  const { archive, checksum } = JSON.parse(raw)
  ensure(
    archive.schemaVersion === 1 &&
      digest(archive) === checksum &&
      digest(
        Object.fromEntries(
          Object.entries(archive.files as Record<string, string>).map(([k, v]) => [k, sha(v)]),
        ),
      ) === digest(archive.hashes) &&
      archive.proposalId + '-' + archive.archiveId === folder,
    'ARCHIVE_INVALID',
    'Archive checksum or identity mismatch',
    422,
  )
  return { archive, checksum, key, raw }
}
function byId(ws: Workspace, archiveId: string) {
  const found = archives(ws).filter((folder) => folder.endsWith('-' + archiveId))
  ensure(found.length === 1, 'NOT_FOUND', 'Archive ID missing or ambiguous', 404)
  return getArchive(ws, found[0])
}
export function listRecovery(model: Model) {
  return {
    broken: [...model.broken.values()],
    conflicting:
      model.active.length > 1
        ? model.active.map((p) => ({ id: p.id, title: p.meta.title, scope: p.meta.scope }))
        : [],
    ...inspectJournal(model.ws),
    archives: model.recovering
      ? []
      : archives(model.ws).map((folder) => {
          try {
            if (folder.startsWith('migration-')) {
              const backup = read(safeJoin(model.ws.archives, folder + '/legacy.json'), 64 * 1024 * 1024)
              if (backup) {
                const data = JSON.parse(backup)
                ensure(
                  data.digest === digest(data.raw),
                  'ARCHIVE_INVALID',
                  'Migration backup checksum mismatch',
                  422,
                )
                return { proposalId: data.id, terminal: 'LegacyBackup', backupId: folder.slice(10), folder }
              }
            }
            const { archive, checksum } = getArchive(model.ws, folder)
            const { archiveId, proposalId, terminal, date } = archive
            return {
              archiveId,
              proposalId,
              terminal,
              date,
              restorable: !!archive.bundle,
              previewDigest: checksum,
            }
          } catch (e) {
            return { folder, error: message(e) }
          }
        }),
  }
}
export function exportBundle(model: Model, selector: Args<'proposal_export' | 'archive_export'>) {
  const bundle = bundleSchema.parse(
    'proposalId' in selector
      ? portable(model.proposal(selector.proposalId))
      : byId(model.ws, selector.archiveId).archive.bundle,
  )
  validateSharing(bundle)
  if (!selector.confirmed)
    return {
      previewDigest: bundle.digest,
      proposalId: bundle.source,
      title: bundle.meta.title,
      scope: bundle.meta.scope,
      files: Object.keys(bundle.files),
      discussions: Object.values(bundle.reviews).flat().length,
      decisions: bundle.decisions.length,
      reports: bundle.evidence.length,
      note: 'Includes diagram text, candidate discussions, metadata, decisions and report summaries. Review before sharing.',
    }
  ensure(selector.previewDigest === bundle.digest, 'STALE_PREVIEW', 'Export selection has changed', 409)
  return bundle
}
const bundleSchema = z.strictObject({
  version: z.literal(1),
  source: id,
  meta: proposalMeta,
  reviews: z.record(z.string(), z.array(threadSchema)),
  base: z.record(z.string(), z.string()),
  overrides: z.record(z.string(), z.string()),
  evidence: z.array(
    z.strictObject({
      stage: z.enum(['design', 'implementation']),
      verdict: z.enum(['passed', 'failed', 'unverified']),
      reviewedAt: z.string(),
      summary: z.string(),
    }),
  ),
  files: z.record(z.string(), z.string()),
  decisions: z.array(z.object({ id: z.string(), reason: z.string().optional() })),
  digest: z.string(),
})
export function importBundle(model: Model, tx: Transaction, args: Args<'proposal_import'>, actor: Actor) {
  const { digest: checksum, ...payload } = bundleSchema.parse(args.bundle)
  ensure(
    digest(fileDigests(payload)) === digest(payload.files),
    'ARCHIVE_INVALID',
    'File digest mismatch',
    422,
  )
  ensure(checksum === digest(payload), 'ARCHIVE_INVALID', 'Bundle checksum mismatch', 422)
  const { meta, base, reviews, overrides } = payload
  meta.status = 'draft'
  if (model.governance === 'strict') meta.governance = 'strict'
  const p = fresh(model, args.proposalId, meta, actor)
  const changes = []
  for (const [key, body] of Object.entries(base)) {
    diagramPath(key)
    ensure(bodyOnly(body) === body, 'INVALID_DIAGRAM', 'Malformed base: ' + key)
    if (p.base.get(key) !== body) changes.push(key)
  }
  for (const path of p.base.keys()) if (!Object.hasOwn(base, path)) changes.push(path)
  p.base = new Map(Object.entries(base))
  p.manifest.base = baseHashes(p.base)
  p.manifest.baseRevision = digest(p.manifest.base)
  for (const [path, body] of Object.entries(overrides)) {
    const d = asDiagram(body)
    ensure(
      bodyOnly(body) === body &&
        inScope(diagramPath(path), meta.scope) &&
        !d.threads.length &&
        !d.issues.length &&
        !meta.deletedDiagrams.includes(path),
      'INVALID_OVERLAY',
      'Invalid imported diagram: ' + path,
    )
    p.manifest.modes[path] = p.base.has(path) ? 'replace' : 'create'
    p.overrides.set(path, d)
  }
  for (const [path, items] of Object.entries(reviews)) {
    ensure(
      inScope(diagramPath(path), meta.scope) && new Set(items.map((t) => t.id)).size === items.length,
      'INVALID_OVERLAY',
      'Invalid discussion path or duplicate ID',
    )
  }
  for (const path of meta.deletedDiagrams) {
    ensure(p.base.has(path), 'INVALID_DELETION', 'Deletion has no base')
    p.manifest.modes[path] = 'delete'
  }
  p.discussions.threads = reviews
  const visible = new Set([...model.formal.keys(), ...p.overrides.keys()])
  for (const path of meta.deletedDiagrams) visible.delete(path)
  const linkErrors = []
  const threeWay = []
  for (const path of new Set([...p.base.keys(), ...changes, ...p.overrides.keys()])) {
    const original = p.base.get(path) ?? null
    const current = model.formal.get(path)?.body ?? null
    const target = visible.has(path) ? (p.overrides.get(path)?.body ?? current) : null
    if (target)
      for (const link of links(path, target, visible)) if (link.error) linkErrors.push({ path, link })
    if (original !== current || current !== target) threeWay.push({ path, base: original, current, target })
  }
  const previewDigest = digest([checksum, model.revision, p.id])
  if (!args.previewDigest) return { previewDigest, changes, threeWay, linkErrors, proposalId: p.id, meta }
  ensure(previewDigest === args.previewDigest, 'STALE_PREVIEW', 'Import preview expired', 409)
  ensure(!linkErrors.length, 'INVALID_LINK', 'Fix invalid diagram links before importing', 422, linkErrors)
  if (payload.evidence.length)
    tx.set('.evolve/' + p.id + '/.history/import.json', json({ reports: payload.evidence }), 'archRoot', null)
  record(p, 'import', actor, { source: payload.source })
  saveProposal(tx, p)
  return { proposalId: p.id, imported: true }
}
function isolate(model: Model, tx: Transaction, args: Args<'recovery_action'>, actor: Actor) {
  ensure(args.proposalId && !args.archiveId, 'PROPOSAL_REQUIRED', 'Choose a damaged or conflicting proposal')
  const name = proposalId(args.proposalId)
  const broken = model.broken.get(name)
  const conflicting = model.active.length > 1 && model.active.some((p) => p.id === name)
  ensure(
    broken?.isolatable || conflicting,
    'RECOVERY_UNSAFE',
    'Only known damaged or conflicting proposals can be isolated',
    409,
  )
  const raw = loadRaw(candidateDirectory(model.ws, name))
  ensure(raw.size, 'RECOVERY_UNSAFE', 'No readable files to preserve', 409)
  const hashes = Object.fromEntries([...raw].map(([key, source]) => [key, sha(source)]))
  const remaining = model.active.filter(
    (p) => p.id !== name && !p.life.approval!.paused && (conflicting || broken?.blocked),
  )
  let bundle: ReturnType<typeof portable> | undefined
  try {
    bundle = portable(model.proposals.get(name) ?? draftFromBackup(name, raw))
  } catch {
    /* Preserve raw data even when a draft cannot be validated. */
  }
  const preview = {
    proposalId: name,
    reason: broken?.message ?? 'Multiple active proposals',
    files: Object.keys(hashes),
    restorable: !!bundle,
    pause: remaining.map((p) => p.id),
  }
  const previewDigest = digest([model.ws.rootInstance, model.revision, preview, hashes])
  if (!args.previewDigest) return { ...preview, previewDigest }
  ensure(args.previewDigest === previewDigest, 'STALE_PREVIEW', 'Recovery selection changed', 409)
  const archiveId = uid()
  const archive = {
    schemaVersion: 1,
    archiveId,
    proposalId: name,
    terminal: 'Isolated',
    date: new Date().toISOString(),
    result: preview,
    files: Object.fromEntries(raw),
    hashes,
    bundle,
  }
  tx.set(
    name + '-' + archiveId + '/archive.json',
    json({ archive, checksum: digest(archive) }),
    'archives',
    null,
  )
  for (const [key, value] of raw) tx.set('.evolve/' + name + '/' + key, null, 'archRoot', value)
  for (const p of remaining) {
    const a = p.life.approval!
    if (p.strict.batches.some((b) => b.state === 'active'))
      interruptBatch(p, inspectStrict(model, p, plan(model, p)).input, 'Conflicting approval recovered')
    a.paused = true
    a.authorized = null
    a.generation++
    record(p, 'pause', actor, { reason: 'recovery', archiveId })
    saveProposal(tx, p)
  }
  return { archiveId, proposalId: name, terminal: archive.terminal, restorable: !!bundle }
}
export function recoveryAction(model: Model, tx: Transaction, args: Args<'recovery_action'>, actor: Actor) {
  if (args.action === 'isolate') return isolate(model, tx, args, actor)
  ensure(args.archiveId, 'INVALID_ACTION', 'Specify the archive to recover')
  model.assertWritable()
  const { archive, checksum, key, raw } = byId(model.ws, args.archiveId)
  ensure(args.action === 'purge' || args.action === 'restore', 'INVALID_ACTION', 'No pending transaction')
  if (args.action === 'purge') {
    ensure(args.previewDigest === checksum, 'STALE_PREVIEW', 'Confirm archive checksum before purge', 409)
    tx.set(key, null, 'archives', raw)
    return { archiveId: args.archiveId, purged: true }
  }
  ensure(archive.bundle, 'RECOVERY_UNSAFE', 'Backup contains raw files only', 409)
  ensure(args.proposalId, 'PROPOSAL_REQUIRED', 'Select a new draft ID')
  return importBundle(model, tx, { ...args, proposalId: args.proposalId, bundle: archive.bundle }, actor)
}
export function migrationPreview(model: Model, name?: string | null) {
  const ids = name ? [name] : [...model.broken.keys()]
  return ids.map((id) => {
    const issue = model.broken.get(id)
    try {
      const raw = loadRaw(candidateDirectory(model.ws, id))
      const metadata = raw.get('proposal.yml')
      const proposal = metadata ? parseYaml(metadata) : {}
      const paths = [...raw.keys()].filter((k) => k.endsWith('.mmd') && !k.startsWith('.'))
      const deletions =
        z.object({ deletedDiagrams: z.array(z.string()) }).safeParse(proposal).data?.deletedDiagrams ?? []
      return {
        id,
        proposal,
        kind: issue?.kind,
        legacyStatus: issue?.legacyStatus,
        paths,
        ...(name && issue?.kind === 'legacy'
          ? {
              comparison: [...new Set([...paths, ...deletions])].map((path) => ({
                path,
                current: model.formal.get(path)?.body ?? null,
                legacy: raw.get(path) ?? null,
                deleted: deletions.includes(path),
              })),
            }
          : {}),
        previewDigest: digest([[...raw], model.revision]),
        reason: issue?.message,
      }
    } catch (error) {
      return { id, kind: issue?.kind, reason: message(error), paths: [] }
    }
  })
}
export function migrate(model: Model, tx: Transaction, args: Args<'migration_apply'>, actor: Actor) {
  const name = proposalId(args.proposalId),
    raw = loadRaw(candidateDirectory(model.ws, name))
  ensure(
    model.broken.get(name)?.kind === 'legacy',
    'MIGRATION_UNSAFE',
    'Only unversioned legacy proposals may be upgraded',
    409,
  )
  const [preview] = migrationPreview(model, name)
  ensure(
    'previewDigest' in preview && args.previewDigest === preview.previewDigest,
    'STALE_PREVIEW',
    'Migration preview expired',
    409,
  )
  const legacy = z.record(z.string(), z.unknown()).parse(preview.proposal)
  ensure(
    !Object.hasOwn(legacy, 'schemaVersion'),
    'MIGRATION_UNSAFE',
    'Versioned proposal metadata is read only',
    409,
  )
  const meta = proposalMeta.parse({ ...legacy, status: 'draft', scope: args.scope })
  checkMeta(meta)
  // Keep the original candidate intact in a verified external backup; produce a distinct, unapproved draft.
  const newName = name.slice(0, 70) + '-migrated-' + uid().slice(0, 8)
  const p = fresh(model, newName, meta, actor)
  for (const path of preview.paths) {
    diagramPath(path)
    const mode = args.choices[path]
    ensure(mode && inScope(path, meta.scope), 'MIGRATION_CHOICE', 'Confirm intent for ' + path)
    const d = asDiagram(raw.get(path)!)
    ensure(!d.issues.length, 'MIGRATION_UNSAFE', 'Malformed annotations: ' + path)
    if (mode === 'create' || mode === 'replace') {
      ensure(p.base.has(path) === (mode === 'replace'), 'MIGRATION_CHOICE', 'Base mismatch: ' + path, 409)
      p.overrides.set(path, asDiagram(d.body + '\n'))
      p.manifest.modes[path] = mode
    } else if (mode === 'delete' && !meta.deletedDiagrams.includes(path)) meta.deletedDiagrams.push(path)
    const original = model.formal.get(path)?.threads ?? []
    ensure(
      mode !== 'inherit' || model.formal.has(path),
      'MIGRATION_CHOICE',
      'Cannot inherit a missing diagram: ' + path,
    )
    const ids = [...original, ...d.threads].map((t) => t.id)
    const threads = d.threads.flatMap((t) => {
      const old = original.find((item) => item.id === t.id)
      if (!old) return [t]
      if (digest(t) === digest(old)) return []
      const id = mintId(ids)
      ids.push(id)
      return [{ ...t, id, originReviewId: t.id, originKey: JSON.stringify([null, path, t.id]) }]
    })
    if (threads.length) p.discussions.threads[path] = threads
  }
  for (const path of meta.deletedDiagrams) {
    ensure(
      p.base.has(path) && !p.overrides.has(path) && args.choices[path] === 'delete',
      'MIGRATION_CHOICE',
      'Confirm deletion: ' + path,
    )
    p.manifest.modes[path] = 'delete'
  }
  const backupId = uid()
  tx.set(
    'migration-' + backupId + '/legacy.json',
    json({ id: name, raw: Object.fromEntries(raw), digest: digest(Object.fromEntries(raw)) }),
    'archives',
    null,
  )
  record(p, 'migration', actor, {
    legacyId: name,
    legacyStatus: preview.legacyStatus ?? legacy.status,
    backupId,
  })
  saveProposal(tx, p)
  for (const [key, value] of raw) tx.set('.evolve/' + name + '/' + key, null, 'archRoot', value)
  return { proposalId: p.id, backupId }
}

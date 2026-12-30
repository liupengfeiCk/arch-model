import { createInterface } from 'node:readline/promises'
import { spawn } from 'node:child_process'
import { parseArgs } from 'node:util'
import { readFileSync, writeFileSync } from 'node:fs'
import { z } from 'zod'
import {
  actions,
  asProblem,
  ensure,
  human,
  mutations,
  Problem,
  schemas,
  targets,
  type Op,
} from '../contracts/index.ts'
import { Engine } from '../core/engine.ts'
import { bind, json, uid } from '../core/paths.ts'
import { DiagramRenderAdapter } from '../../src/diagram-render-adapter.ts'
import { CodexAdapter } from '../../integrations/codex.ts'
import { start } from '../server/server.ts'
import { call, connect, findServer, local } from './client.ts'
import { initialization, setup } from './setup.ts'
import { serveMcp } from '../mcp/index.ts'

const commands: Record<string, Op> = {
  status: 'get_status',
  tree: 'get_tree',
  diff: 'get_diff',
  check: 'diagram_check',
  'diagram get': 'get_diagram',
  'diagram write': 'diagram_write',
  'diagram delete': 'diagram_delete',
  'review list': 'review_list',
  'review add': 'review_add',
  'review reply': 'review_reply',
  'review resolve': 'review_resolve',
  'review reopen': 'review_reopen',
  'review delete': 'review_delete',
  'review transfer': 'review_transfer',
  'review clear-resolved': 'review_clear_resolved',
  'proposal list': 'proposal_list',
  'proposal get': 'proposal_get',
  'proposal status': 'proposal_progress',
  'proposal diff': 'proposal_diff',
  'proposal write': 'proposal_write',
  'proposal rebase': 'proposal_rebase',
  'proposal decide': 'proposal_decide',
  'proposal import': 'proposal_import',
  'proposal export': 'proposal_export',
  'task create': 'task_create',
  'task get': 'task_get',
  'task check': 'task_check',
  'task revoke': 'task_revoke',
  'batch start': 'batch_start',
  'batch complete': 'batch_complete',
  'batch fail': 'batch_fail',
  'test record': 'test_record',
  'test list': 'test_list',
  'evidence list': 'evidence_list',
  'evidence submit': 'evidence_submit',
  'evidence recheck': 'evidence_recheck',
  'recovery list': 'recovery_list',
  'operation get': 'operation_get',
}
for (const action of actions) commands['proposal ' + action] = 'proposal_action'
for (const action of ['restore', 'purge', 'continue', 'rollback', 'isolate'])
  commands['recovery ' + action] = 'recovery_action'

const string = { type: 'string' } as const,
  flag = { type: 'boolean' } as const
const options = {
  workspace: { ...string, short: 'w' },
  json: flag,
  help: { ...flag, short: 'h' },
  version: { ...flag, short: 'v' },
  proposal: string,
  path: string,
  embedded: string,
  open: flag,
  port: string,
  background: flag,
  'no-browser': flag,
  offline: flag,
  project: flag,
  'ignore-evolve': flag,
  preview: flag,
  uninstall: flag,
  apply: flag,
  'lock-only': flag,
  governance: string,
  'all-proposals': flag,
  'session-tag': string,
  input: { ...string, short: 'i' },
  output: { ...string, short: 'o' },
  archive: string,
  'operation-id': string,
  schema: flag,
  reason: string,
}
const asJson = process.argv.includes('--json')
function print(value: unknown) {
  console.log(
    asJson ? JSON.stringify({ ok: true, value }) : typeof value === 'string' ? value : json(value).trimEnd(),
  )
}
const usage =
  `Arch Model 0.6.0 · 本地架构工作台

  arch-model init [--preview | --ignore-evolve]       在项目中建立 .arch
  arch-model open [--no-browser]            打开看板或返回一次性链接
  arch-model serve [--port PORT] [--embedded codex]   前台启动本地服务
  arch-model check [PATH...] [--proposal ID | --all-proposals]
  arch-model setup <` +
  targets.join('|') +
  `> [--project] [--uninstall] [--preview]   仅配置当前项目
  arch-model doctor | mcp
  arch-model <command> [--workspace DIR] [--json] [--input request.json]

` +
  Object.keys(commands).join(' · ') +
  `

Use --schema on a command to inspect its JSON input. Machine writes accept JSON on stdin.
Human decisions require terminal confirmation. Checks are read-only. See docs/cli.md.`

function requireTTY() {
  ensure(
    process.stdin.isTTY && process.stderr.isTTY,
    'HUMAN_ONLY',
    'Confirm in the local board or an interactive terminal',
    403,
  )
}
function previewState(state: Record<string, unknown>) {
  const meta = state.meta as Record<string, unknown>
  return {
    proposalId: state.id,
    title: meta.title,
    phase: state.phase,
    governance: state.governance,
    scope: meta.scope,
    changed: state.changed,
    deletedDiagrams: meta.deletedDiagrams,
    emptyTarget: meta.emptyTarget,
    remaining: state.remaining,
    conflicts: state.conflicts,
    blockers: state.blockers,
    decisions: meta.edgeDecisions,
    activeAuthorization: !!state.authorizationId,
    proposalRevision: state.proposalRevision,
    stateRevision: state.stateRevision,
  }
}
async function confirm(preview: unknown) {
  requireTTY()
  const rl = createInterface({ input: process.stdin, output: process.stderr })
  try {
    const response = await rl.question(json(preview) + 'Confirm this change (type yes): ')
    ensure(response.trim() === 'yes', 'CANCELLED', 'Cancelled')
  } finally {
    rl.close()
  }
}
async function launch(url: string) {
  const program =
    process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'
  const child = spawn(program, [url], { windowsHide: true, detached: true, stdio: 'ignore' })
  child.on('error', () => console.error('Open the displayed link in a browser.'))
  child.unref()
}
async function main() {
  const { positionals, values: v } = parseArgs({ options, allowPositionals: true })
  const [group, sub, ...rest] = positionals
  if (v.version) return print('0.6.0')
  if (!group || v.help || group === 'help') return print(usage)
  ensure(
    group === 'setup' || (!v.project && !v.uninstall),
    'INVALID_INPUT',
    '--project and --uninstall apply only to setup',
  )
  const key = Object.hasOwn(commands, group) ? group : group + ' ' + sub
  let op: Op | undefined = Object.hasOwn(commands, key) ? commands[key] : undefined
  if (group === 'migrate') op = v.apply ? 'migration_apply' : 'migration_preview'
  if (op === 'diagram_check' && v.proposal && !v['all-proposals']) op = 'proposal_check'
  if (op === 'proposal_rebase' && v.preview) op = 'proposal_rebase_preview'
  if (op === 'proposal_export' && v.archive) op = 'archive_export'
  if (v.output)
    ensure(op === 'proposal_export' || op === 'archive_export', 'INVALID_OUTPUT', '-o is for exports')
  if (v.schema && op) return print(z.toJSONSchema(schemas[op], { io: 'input' }))
  if (v.offline) {
    const special =
      ['open', 'serve', 'mcp'].includes(group) || (['init', 'setup'].includes(group) && !v.preview)
    ensure(
      !special && !(op && mutations.has(op)),
      'READ_ONLY',
      'Offline mode supports only read operations and previews',
      403,
    )
  }
  const ws = bind(v.workspace ?? process.env.ARCH_MODEL_WORKSPACE ?? process.cwd())
  ensure(
    !v.embedded || (group === 'serve' && v.embedded === 'codex' && !v.background),
    'INVALID_HOST',
    'Use serve --embedded codex in the foreground',
  )
  if (group === 'doctor') {
    const renderer = new DiagramRenderAdapter()
    try {
      const render = await renderer.check('flowchart LR\nA-->B')
      const service = !v.offline && (await findServer(ws))
      print({
        runtime: process.version,
        platform: process.platform,
        archRoot: ws.archRoot,
        connected: !!service,
        renderer: render,
        targets,
      })
      if (!render.ok) process.exitCode = 4
    } finally {
      await renderer.dispose()
    }
    return
  }
  if (group === 'setup') {
    if (!v.preview) requireTTY()
    const changes = setup(ws, sub, v.uninstall ?? false)
    const apply = !v.preview && !changes.preview.skipped
    if (apply) {
      await confirm(changes.preview)
      changes.apply()
    }
    return print({ ...changes.preview, applied: apply })
  }
  if (group === 'serve') {
    const port = v.port === undefined ? 0 : Number(v.port)
    ensure(Number.isInteger(port) && port >= 0 && port <= 65535, 'INVALID_PORT', 'Invalid port')
    const idleMs = Number(process.env.ARCH_MODEL_IDLE_MS ?? 120000)
    ensure(
      Number.isInteger(idleMs) && idleMs >= 1000 && idleMs <= 86400000,
      'INVALID_TIMEOUT',
      'Invalid ARCH_MODEL_IDLE_MS',
    )
    const previous = await findServer(ws)
    if (previous) {
      ensure(
        !v.embedded && (!port || port === previous.port),
        'WORKSPACE_BUSY',
        'Another service is already bound. Stop it before changing launch options.',
        409,
      )
      if (!v.background)
        print({ ...((await local(previous, 'open', {})) as object), project: ws.projectRoot, reused: true })
      return
    }
    const server = await start(ws, {
      port,
      idleMs: v.background ? idleMs : undefined,
      agent: v.embedded ? new CodexAdapter(ws) : undefined,
    })
    const stop = () => {
      void server.close()
    }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
    if (!v.background) print({ url: server.ticket(), project: ws.projectRoot })
    return
  }
  if (group === 'mcp') {
    const mcpInstanceId = uid()
    let current = ws
    return serveMcp((op, input) => {
      // A persistent adapter can outlive init or a root replacement. Rebind
      // only before a new call and never replay a write or jump to a sibling.
      try {
        current.verify()
      } catch (e) {
        if (!(e instanceof Problem && e.code === 'ROOT_CHANGED')) throw e
        const next = bind(ws.projectRoot, ws.state)
        ensure(next.archRootId === ws.archRootId, 'ROOT_CHANGED', 'Select the new workspace explicitly', 409)
        current = next
      }
      return call(current, op, input, { channel: 'mcp', mcpInstanceId })
    })
  }
  if (group === 'init') {
    const changes = initialization(ws)
    if (v.preview) return print(changes.preview)
    const append = v['ignore-evolve'] && changes.preview.ignore
    if (append) await confirm(changes.preview)
    const server = await findServer(ws)
    if (server) await local(server, 'init', {})
    else {
      const engine = new Engine(ws, { writer: true, initialize: true })
      await engine.dispose()
    }
    if (append) changes.ignore(bind(ws.projectRoot, ws.state))
    return print({
      archRoot: ws.archRoot,
      archRootId: ws.archRootId,
      ignoreSuggestion: append ? null : changes.preview.ignore,
    })
  }
  if (group === 'open') {
    const result = (await local(await connect(ws), 'open', {})) as { url: string }
    print(result)
    if (!v['no-browser'] && !v.json && process.stdout.isTTY) await launch(result.url)
    return
  }
  ensure(op, 'UNKNOWN_COMMAND', 'Unknown command. See --help.')
  const manual = human.has(op) && op !== 'recovery_list' && op !== 'migration_preview'
  if (manual) requireTTY()
  const write = mutations.has(op)
  const input: Record<string, unknown> = {}
  if (v.input || (write && !process.stdin.isTTY && !manual)) {
    const raw = readFileSync(v.input ?? 0, 'utf8')
      .replace(/^\uFEFF/, '')
      .trim()
    ensure(Buffer.byteLength(raw) <= 8 * 1024 * 1024, 'TOO_LARGE', 'Input too large')
    if (raw) {
      const data = JSON.parse(raw)
      ensure(
        data && typeof data === 'object' && !Array.isArray(data),
        'INVALID_INPUT',
        'Expected JSON object',
      )
      if (op === 'proposal_import') input.bundle = data
      else
        for (const [k, value] of Object.entries(data))
          Object.defineProperty(input, k, { value, enumerable: true, writable: true, configurable: true })
    }
  }
  const assign = (field: string, value?: string | boolean) => {
    if (value === undefined) return
    ensure(
      input[field] === undefined || input[field] === value,
      'INVALID_INPUT',
      'Conflicting values for ' + field,
    )
    input[field] = value
  }
  if (op === 'diagram_check' || op === 'proposal_check') {
    if (positionals.length > 1) input.paths = positionals.slice(1)
    if (v['all-proposals']) input.allProposals = true
  }
  if (op === 'get_diagram' || op === 'diagram_delete') assign('path', v.path ?? rest[0])
  if (op === 'review_list' || op === 'get_diff')
    assign('path', v.path ?? (op === 'review_list' ? rest[0] : sub))
  if (op === 'review_list' && v.open) input.open = true
  assign('proposalId', v.proposal)
  if (['proposal', 'batch', 'test', 'evidence'].includes(group) && op !== 'archive_export')
    assign('proposalId', rest[0])
  if (group === 'task') assign('taskId', rest[0])
  if (group === 'operation') assign('operationId', rest[0])
  if (group === 'recovery' && op === 'recovery_action') {
    assign('action', sub)
    assign(sub === 'isolate' ? 'proposalId' : 'archiveId', rest[0])
  }
  if (op === 'archive_export') assign('archiveId', v.archive)
  if (op === 'proposal_action') {
    assign('action', sub)
    assign('lockOnly', v['lock-only'])
    assign('governance', v.governance)
    assign('reason', v.reason)
    assign('path', v.path)
  }
  assign('operationId', v['operation-id'])
  if (write) input.operationId ??= uid()
  const source = {
    channel: 'cli' as const,
    sessionTag: v['session-tag'],
    interactive: human.has(op) || (op === 'operation_get' && !!process.stdin.isTTY && !!process.stderr.isTTY),
  }
  let offline: Engine | undefined
  if (v.offline || (!write && !manual && !(await findServer(ws)))) {
    ensure(!write && !manual, 'READ_ONLY', 'Cannot write in offline mode', 403)
    offline = new Engine(ws)
  }
  const run = (op: Op, params: unknown) =>
    offline
      ? offline.run(op, params, { human: source.interactive, channel: 'cli' })
      : call(ws, op, params, source)
  try {
    if (manual) {
      let preview: unknown = input
      if (
        input.proposalId &&
        ['proposal_action', 'proposal_rebase', 'proposal_decide', 'diagram_delete'].includes(op)
      ) {
        const summary = (await run('proposal_get', { proposalId: input.proposalId })) as Record<
          string,
          unknown
        >
        const impact: Record<string, unknown> = { target: previewState(summary) }
        preview = impact
        if (op === 'proposal_rebase')
          impact.comparison = (
            (await run('proposal_rebase_preview', { proposalId: input.proposalId })) as { threeWay: unknown }
          ).threeWay
        if (op === 'proposal_action') {
          if (input.action === 'approve' || input.action === 'replace')
            impact.authorizeImmediately = summary.governance === 'standard' && !input.lockOnly
          if (input.action === 'replace') {
            const prior = input.prior as Record<string, unknown> | undefined
            ensure(prior?.proposalId, 'PRIOR_REQUIRED', 'Supply the active proposal to replace')
            const current = (await run('proposal_get', { proposalId: prior.proposalId })) as Record<
              string,
              unknown
            >
            ensure(
              current.proposalRevision === prior.proposalRevision &&
                current.stateRevision === prior.stateRevision,
              'STALE_PREVIEW',
              'Prior proposal changed',
              409,
            )
            impact.superseded = previewState(current)
          }
          if (input.action === 'confirm-review')
            impact.review = (
              summary.strict as { records: { reports: { id: string }[] } } | undefined
            )?.records.reports.find((r) => r.id === input.reportId)
        }
        input.proposalRevision ??= summary.proposalRevision
        input.stateRevision ??= summary.stateRevision
        if (op === 'proposal_action') input.previewDigest ??= summary.previewDigest
        if (op === 'diagram_delete') {
          const doc = (await run('get_diagram', { path: input.path })) as {
            revision: string
            body: string
            reviews: unknown[]
          }
          impact.deletion = {
            path: input.path,
            body: doc.body,
            reviews: doc.reviews,
            transferImpl: !!input.transferImpl,
          }
          input.expectedRevision ??= doc.revision
          input.authorizationId ??= summary.authorizationId
        }
      }
      input.confirmed = true
      if (op === 'proposal_export' || op === 'archive_export') {
        const manifest = (await run(op, { ...input, confirmed: false })) as { previewDigest: string }
        input.previewDigest = manifest.previewDigest
        preview = { ...manifest, destination: v.output ?? 'stdout' }
      }
      if (op === 'proposal_import' || (op === 'recovery_action' && ['restore', 'isolate'].includes(sub))) {
        preview = await run(op, { ...input, operationId: uid(), previewDigest: undefined })
        input.previewDigest = (preview as { previewDigest: string }).previewDigest
      }
      if (op === 'recovery_action' && sub === 'purge') {
        preview = await run('recovery_list', {})
        input.previewDigest = (
          preview as { archives: { archiveId: string; previewDigest: string }[] }
        ).archives.find((a) => a.archiveId === input.archiveId)?.previewDigest
      }
      if (op === 'migration_apply') preview = await run('migration_preview', { proposalId: input.proposalId })
      if (op === 'recovery_action' && (sub === 'rollback' || sub === 'continue'))
        preview = await run('recovery_list', {})
      // Confirm the exact arguments that will be sent, together with the
      // affected resources. Do not dump authorization tokens or entire bundles.
      const { authorizationId, bundle, confirmed, ...request } = input
      await confirm({
        workspace: ws.projectRoot,
        operation: op,
        request,
        impact: preview === input ? undefined : preview,
      })
    }
    const result = await run(op, input)
    if (v.output) {
      try {
        writeFileSync(v.output, json(result), { flag: 'wx', mode: 0o600 })
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST')
          throw new Problem(
            'OUTPUT_EXISTS',
            'Output file already exists. Choose another filename with --output: ' + v.output,
            409,
          )
        throw e
      }
      print({ written: v.output })
    } else print(result)
    if ((op === 'diagram_check' || op === 'proposal_check') && !(result as { passed: boolean }).passed)
      process.exitCode = 1
  } finally {
    await offline?.dispose()
  }
}
try {
  await main()
} catch (error) {
  const problem =
    error instanceof SyntaxError || error instanceof TypeError
      ? new Problem('INVALID_INPUT', error.message)
      : asProblem(error)
  if (asJson) console.log(JSON.stringify({ ok: false, error: problem.toJSON() }))
  else console.error(problem.code + ': ' + problem.message, problem.details ?? '')
  process.exitCode = problem.status >= 500 ? 4 : problem.status === 409 ? 3 : 2
}

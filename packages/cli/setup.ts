import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync } from 'node:fs'
import { parse as parseToml } from 'smol-toml'
import { parse as parseJson, modify, applyEdits, type ParseError } from 'jsonc-parser'
import { templates, skillNames, targets } from '../../integrations/targets.ts'
import { ensure, type HostTarget } from '../contracts/index.ts'
import { digest, json, read, safeJoin, type Workspace } from '../core/paths.ts'
import { atomic } from '../core/storage.ts'

const codexBlock =
  '# BEGIN arch-model\n[mcp_servers.arch_model]\ncommand = "arch-model"\nargs = ["mcp"]\n# END arch-model'
const agentBlock =
  '<!-- BEGIN arch-model -->\nUse arch-model status --json to inspect architecture. Use the CLI and the arch-modeling, arch-evolve or arch-review skill for .arch files. Read candidate diagrams with diagram get --proposal to include discussions. Do not modify .arch directly.\n<!-- END arch-model -->'
const command = { command: 'arch-model', args: ['mcp'] }
function config(text: string, target: HostTarget, remove: boolean) {
  const newline = text.includes('\r\n') ? '\r\n' : '\n'
  const table = templates[target].table
  if (!table) {
    const block = (target === 'codex' ? codexBlock : agentBlock).replaceAll('\n', newline)
    if (text.includes(block)) {
      if (target === 'codex') {
        // TOML comments do not terminate a table. A field appended after
        // the end marker can still belong to this server.
        const servers = parseToml(text).mcp_servers as Record<string, unknown>
        ensure(
          servers?.arch_model && digest(servers.arch_model) === digest(command),
          'SETUP_CONFLICT',
          'Managed Codex server changed, preserving its table',
          409,
        )
      }
      if (!remove) return text
      const updated = text.replace(block + newline, '').replace(block, '')
      if (target === 'codex') parseToml(updated)
      return updated
    }
    ensure(!text.includes('BEGIN arch-model'), 'SETUP_CONFLICT', 'Managed section has changed', 409)
    if (remove) return text
    if (target === 'codex') {
      const parsed = parseToml(text)
      ensure(
        !(parsed.mcp_servers as Record<string, unknown>)?.arch_model,
        'SETUP_CONFLICT',
        'Existing arch_model server is not managed by setup',
        409,
      )
    }
    const updated = text + (text && !text.endsWith('\n') ? newline : '') + block + newline
    if (target === 'codex') parseToml(updated)
    return updated
  }
  const errors: ParseError[] = []
  const doc = parseJson(text || '{}', errors, { allowTrailingComma: true })
  ensure(
    !errors.length && doc && typeof doc === 'object' && !Array.isArray(doc),
    'SETUP_CONFLICT',
    'Cannot parse existing MCP config',
    409,
  )
  const value = target === 'vscode' ? { type: 'stdio', ...command } : command
  const servers = doc[table]
  ensure(
    !Object.hasOwn(doc, table) || (servers && typeof servers === 'object' && !Array.isArray(servers)),
    'SETUP_CONFLICT',
    'Invalid server table, preserving it',
    409,
  )
  const present = servers && Object.hasOwn(servers, 'arch_model')
  ensure(
    !present || digest(servers.arch_model) === digest(value),
    'SETUP_CONFLICT',
    'Server configuration changed, preserving it',
    409,
  )
  if (remove ? !present : present) return text
  return applyEdits(
    text || '{}',
    modify(text || '{}', [table, 'arch_model'], remove ? undefined : value, {
      formattingOptions: { insertSpaces: true, tabSize: 2, eol: newline },
    }),
  )
}

interface Change {
  path: string
  before: string | null
  after: string | null
}
type Receipt = { targets: HostTarget[]; created: Record<string, string>; directories?: string[] }
const skillFiles = skillNames.flatMap((name) => [name + '/SKILL.md', name + '/references/method.md'])
function parentPaths(file: string) {
  const parts = file.split('/')
  return parts.slice(1).map((_, i) => parts.slice(0, i + 1).join('/'))
}
function removeEmpty(ws: Workspace, directories: string[]) {
  for (const dir of directories) {
    try {
      rmdirSync(safeJoin(ws.projectRoot, dir))
    } catch (e) {
      if (!['ENOTEMPTY', 'EEXIST', 'ENOENT'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e
    }
  }
}
export function setup(ws: Workspace, name: string, remove: boolean) {
  ensure(
    targets.some((value) => value === name),
    'INVALID_TARGET',
    'Choose ' + targets.join(', '),
  )
  const target = name as HostTarget
  const receiptPath = safeJoin(ws.runtime, 'installations.json')
  const prior = read(receiptPath)
  const receipt: Receipt = prior ? JSON.parse(prior) : { targets: [], created: {} }
  const { skills, config: configFile } = templates[target]
  const changes: Change[] = []
  const already = receipt.targets.includes(target)
  const warnings: string[] = []
  if (remove && !already)
    warnings.push(
      'No local setup receipt for this project and target. Files were preserved. Review ' +
        configFile +
        ' and ' +
        skills +
        ' manually.',
    )
  const managed = Object.keys(receipt.created)
  const change = (path: string, after: string | null) => {
    const before = read(safeJoin(ws.projectRoot, path))
    if (before !== after) changes.push({ path, before, after })
  }
  if (!remove || already) {
    const input = read(safeJoin(ws.projectRoot, configFile))
    const managedConfig = receipt.created[configFile]
    if (remove && !managedConfig) {
      if (input !== null) warnings.push('Preserving pre-existing configuration: ' + configFile)
    } else if (!remove || input !== null) {
      const next = config(input ?? '', target, remove)
      if (!remove && next !== input && !managedConfig)
        receipt.created[configFile] = input === null ? 'new' : 'section'
      const empty =
        !next.trim() ||
        (templates[target].table &&
          !/\/\/|\/\*/.test(next) &&
          digest(parseJson(next)) === digest({ [templates[target].table!]: {} }))
      change(configFile, remove && empty && receipt.created[configFile] === 'new' ? null : next)
    }
    if (remove) delete receipt.created[configFile]
    receipt.targets = receipt.targets.filter((item) => item !== target)
    if (!remove) receipt.targets.push(target)
    const shared = receipt.targets.some((t) => templates[t].skills === skills)
    for (const skill of skillFiles) {
      const path = skills + '/' + skill
      const original = read(safeJoin(ws.projectRoot, path))
      if (remove) {
        if (shared) continue
        if (original !== null) {
          if (!receipt.created[path]) warnings.push('Preserving pre-existing skill: ' + path)
          else if (digest(original) === receipt.created[path]) change(path, null)
          else warnings.push('Preserving modified skill: ' + path)
        }
        delete receipt.created[path]
      } else {
        const url = new URL('../skills/' + skill, import.meta.url)
        const body = readFileSync(
          existsSync(url) ? url : new URL('../../skills/' + skill, import.meta.url),
          'utf8',
        )
        ensure(
          original === null || original === body || digest(original) === receipt.created[path],
          'SETUP_CONFLICT',
          'Preserving modified skill: ' + path,
          409,
        )
        if (original !== body) {
          change(path, body)
          receipt.created[path] = digest(body)
        }
      }
    }
  }
  const released = new Set(managed.filter((file) => !receipt.created[file]).flatMap(parentPaths))
  const retained = new Set(Object.keys(receipt.created).flatMap(parentPaths))
  const prune = (receipt.directories ?? [])
    .filter((dir) => released.has(dir) && !retained.has(dir))
    .sort((a, b) => b.length - a.length)
  return {
    preview: {
      target,
      scope: 'project',
      skipped: remove && !already,
      warnings,
      removeIfEmpty: prune,
      remove,
      changes: changes.map(({ path, before, after }) => ({
        path,
        action: after === null ? 'delete' : before === null ? 'create' : 'merge',
        managed:
          path === configFile
            ? target === 'generic'
              ? agentBlock
              : target === 'codex'
                ? codexBlock
                : json(target === 'vscode' ? { type: 'stdio', ...command } : command)
            : undefined,
      })),
    },
    apply() {
      if (remove && !already) return
      ws.verify()
      ensure(read(receiptPath) === prior, 'STALE_PREVIEW', 'Setup receipt changed', 409)
      for (const c of changes)
        ensure(
          read(safeJoin(ws.projectRoot, c.path)) === c.before,
          'STALE_PREVIEW',
          'Setup file changed: ' + c.path,
          409,
        )
      const done: Change[] = []
      const createdDirs: string[] = []
      try {
        for (const c of changes) {
          const target = safeJoin(ws.projectRoot, c.path)
          if (c.after === null) unlinkSync(target)
          else {
            for (const dir of parentPaths(c.path)) {
              const absolute = safeJoin(ws.projectRoot, dir)
              if (existsSync(absolute)) continue
              mkdirSync(absolute, { mode: 0o700 })
              createdDirs.push(dir)
            }
            atomic(target, c.after)
          }
          done.push(c)
        }
        removeEmpty(ws, prune)
        receipt.directories = [
          ...(receipt.directories ?? []).filter((dir) => !prune.includes(dir)),
          ...createdDirs,
        ]
        atomic(receiptPath, json(receipt))
      } catch (e) {
        for (const c of done.reverse()) {
          const target = safeJoin(ws.projectRoot, c.path)
          if (read(target) !== c.after) continue
          if (c.before === null) unlinkSync(target)
          else atomic(target, c.before)
        }
        removeEmpty(ws, createdDirs.reverse())
        throw e
      }
    },
  }
}

export function initialization(ws: Workspace) {
  const rule = '/.arch/.evolve/'
  const file = safeJoin(ws.projectRoot, '.gitignore')
  const before = read(file)
  const eol = before?.includes('\r\n') ? '\r\n' : '\n'
  const required = !before?.split(/\r?\n/).some((line) => line === rule || line === rule.slice(1))
  const preview = {
    archRoot: ws.archRoot,
    create: !ws.exists,
    ignore: required ? { file: '.gitignore', append: rule } : null,
    note: 'Only add this rule when intended. Already tracked files stay tracked.',
  }
  return {
    preview,
    ignore(bound: Workspace = ws) {
      bound.verify()
      ensure(bound.archRootId === ws.archRootId, 'ROOT_CHANGED', 'Project changed during initialization', 409)
      if (!required) return
      ensure(
        read(safeJoin(ws.projectRoot, '.gitignore')) === before,
        'STALE_PREVIEW',
        'Ignore file changed',
        409,
      )
      atomic(file, (before ?? '') + (before && !before.endsWith('\n') ? eol : '') + rule + eol)
    },
  }
}

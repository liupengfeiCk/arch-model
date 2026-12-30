import { expect, it } from 'vitest'
import { readFileSync, existsSync, mkdirSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { parse as toml } from 'smol-toml'
import { parse as json } from 'jsonc-parser'
import { initialization, setup } from '../../packages/cli/setup.ts'
import { templates, targets, skillNames } from '../../integrations/targets.ts'
import { schemas } from '../../packages/contracts/index.ts'
import { fixture, put } from './fixtures.ts'

it('A41: installs and uninstalls all five targets without taking ownership of other config', () => {
  const { ws, project } = fixture()
  put(join(project, '.codex/config.toml'), '# existing\n[mcp_servers.keep]\ncommand = "keep"\n')
  put(join(project, '.vscode/mcp.json'), '{\n// my comment\n"servers":{"other":{"args":["--arg"]}}}')
  put(join(project, 'AGENTS.md'), 'user guidance\n')
  const get = (key: string) => readFileSync(join(project, key), 'utf8')
  for (const target of targets) {
    const plan = setup(ws, target, false)
    expect(plan.preview.changes.length).toBeGreaterThan(0)
    plan.apply()
    expect(setup(ws, target, false).preview.changes).toEqual([])
    for (const skill of skillNames) {
      const base = templates[target].skills + '/' + skill
      const entry = get(base + '/SKILL.md')
      expect(entry).toContain('name: ' + skill)
      expect(entry).toContain('(references/method.md)')
      expect(get(base + '/references/method.md')).toEqual(
        readFileSync('skills/' + skill + '/references/method.md', 'utf8'),
      )
    }
  }
  expect(toml(get('.codex/config.toml')).mcp_servers).toMatchObject({
    keep: { command: 'keep' },
    arch_model: { command: 'arch-model' },
  })
  expect(json(get('.vscode/mcp.json')).servers.arch_model).toMatchObject({ type: 'stdio' })
  expect(json(get('.cursor/mcp.json')).mcpServers.arch_model.args).toEqual(['mcp'])
  expect(json(get('.mcp.json')).mcpServers.arch_model.args).toEqual(['mcp'])
  for (const target of targets) setup(ws, target, true).apply()
  expect(get('AGENTS.md')).toBe('user guidance\n')
  expect(get('.codex/config.toml')).not.toContain('arch_model')
  expect(get('.vscode/mcp.json')).toContain('my comment')
  expect(json(get('.vscode/mcp.json')).servers).toEqual({ other: { args: ['--arg'] } })
  expect(existsSync(join(project, '.agents/skills/arch-evolve/SKILL.md'))).toBe(false)
  for (const root of ['.agents', '.claude', '.cursor']) expect(existsSync(join(project, root))).toBe(false)
  expect(() => setup(ws, 'unknown', false)).toThrow()
})
it('R-03: the installed modeling and evolution examples are valid standalone inputs', () => {
  const { ws, project } = fixture()
  setup(ws, 'generic', false).apply()
  const read = (name: string) => readFileSync(join(project, '.agents/skills', name), 'utf8')
  const inline = (text: string) => JSON.parse(text.match(/`(\{"operationId".*?\})`/)![1])
  expect(schemas.diagram_write.parse(inline(read('arch-modeling/SKILL.md'))).intent).toBe('model')
  const draft = inline(read('arch-evolve/SKILL.md'))
  expect(schemas.proposal_write.parse(draft).meta.complexity).toBeUndefined()
  const meta = JSON.parse(read('arch-evolve/references/method.md').split('```json')[1].split('```')[0])
  expect(schemas.proposal_write.parse({ ...draft, meta }).meta.edgeDecisions?.[0].verdict).toBe('pending')
})
it('R-10: preserve pre-existing directories and edited files, never assume ownership in another checkout', () => {
  const { ws, project } = fixture()
  mkdirSync(join(project, '.agents'))
  setup(ws, 'codex', false).apply()
  setup(ws, 'cursor', false).apply()
  const skill = '.agents/skills/arch-review/SKILL.md'
  const ref = '.agents/skills/arch-review/references/method.md'
  const other = fixture()
  for (const file of [skill, ref, '.codex/config.toml'])
    put(join(other.project, file), readFileSync(join(project, file), 'utf8'))
  const noReceipt = setup(other.ws, 'codex', true)
  expect(noReceipt.preview).toMatchObject({
    scope: 'project',
    skipped: true,
    changes: [],
    warnings: [expect.stringContaining('receipt')],
  })
  noReceipt.apply()
  expect(existsSync(join(other.project, ref))).toBe(true)
  expect(existsSync(join(other.project, '.codex/config.toml'))).toBe(true)
  setup(other.ws, 'codex', false).apply()
  const afterInstall = setup(other.ws, 'codex', true)
  expect(afterInstall.preview.warnings).toContainEqual(expect.stringContaining('.codex/config.toml'))
  expect(afterInstall.preview.warnings).toContainEqual(expect.stringContaining(ref))
  afterInstall.apply()
  expect(existsSync(join(other.project, ref))).toBe(true)
  expect(existsSync(join(other.project, '.codex/config.toml'))).toBe(true)
  setup(ws, 'codex', true).apply()
  expect(existsSync(join(project, '.codex'))).toBe(false)
  expect(existsSync(join(project, ref))).toBe(true)
  put(join(project, ref), 'my notes')
  const remove = setup(ws, 'cursor', true)
  expect(remove.preview.warnings[0]).toContain(ref)
  remove.apply()
  expect(existsSync(join(project, skill))).toBe(false)
  expect(readFileSync(join(project, ref), 'utf8')).toBe('my notes')
  const before = fixture()
  mkdirSync(join(before.project, '.agents/skills'), { recursive: true })
  const config = join(before.project, '.codex/config.toml')
  put(config, '# pre-existing\n')
  setup(before.ws, 'codex', false).apply()
  unlinkSync(config)
  setup(before.ws, 'codex', true).apply()
  expect(existsSync(config)).toBe(false)
  expect(existsSync(join(before.project, '.agents/skills'))).toBe(true)
  expect(existsSync(join(before.project, '.agents/skills/arch-review'))).toBe(false)
})
it('A41: never overwrites a concurrent edit or a user-managed skill', () => {
  const { ws, project } = fixture()
  const plan = setup(ws, 'codex', false)
  put(join(project, '.agents/skills/arch-modeling/SKILL.md'), 'custom')
  expect(() => plan.apply()).toThrow(/changed/)
  expect(() => setup(ws, 'codex', false)).toThrow(/Preserving/)
  expect(existsSync(join(project, '.codex/config.toml'))).toBe(false)
})

it('A02: initialization previews optional ignore changes, preserves CRLF and detects concurrent changes', () => {
  const { ws, project } = fixture()
  const file = join(project, '.gitignore')
  put(file, 'private/\r\ncache')
  const setup = initialization(ws)
  expect(setup.preview.create).toBe(true)
  expect(existsSync(ws.archRoot)).toBe(false)
  expect(readFileSync(file, 'utf8')).toBe('private/\r\ncache')
  ws.init()
  setup.ignore()
  expect(readFileSync(file, 'utf8')).toBe('private/\r\ncache\r\n/.arch/.evolve/\r\n')
  expect(initialization(ws).preview.ignore).toBeNull()
  put(file, 'changed')
  expect(() => setup.ignore()).toThrow(/changed/)
})

it('C25: preserve an empty user skill and TOML fields outside the comment markers', () => {
  const { project, ws } = fixture()
  const file = join(project, '.codex/config.toml')
  put(file, '[mcp_servers.other]\ncommand="unrelated"\n')
  setup(ws, 'codex', false).apply()
  const changed = readFileSync(file, 'utf8') + 'env = { FLAG = "keep association" }\n'
  put(file, changed)
  expect(() => setup(ws, 'codex', true)).toThrow(/changed/i)
  expect(readFileSync(file, 'utf8')).toBe(changed)
  expect((toml(changed).mcp_servers as any).other.env).toBeUndefined()
  const other = fixture()
  const empty = join(other.project, '.agents/skills/arch-modeling/SKILL.md')
  put(empty, '')
  expect(() => setup(other.ws, 'codex', false)).toThrow(/Preserving/)
  expect(readFileSync(empty, 'utf8')).toBe('')
  expect(existsSync(join(other.project, '.codex/config.toml'))).toBe(false)
  const custom = join(project, '.mcp.json')
  for (const stored of ['{"mcpServers":{"arch_model":null}}', '{"mcpServers":false}']) {
    put(custom, stored)
    expect(() => setup(ws, 'claude', false)).toThrow(/preserving/i)
    expect(readFileSync(custom, 'utf8')).toBe(stored)
  }
})
it('C26: offline CLI rejects special mutation and service commands before dispatch', () => {
  const { project, state, ws } = fixture()
  const invoke = (...args: string[]) =>
    spawnSync(process.execPath, ['dist/cli.js', ...args, '-w', project, '--offline', '--json'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 8000,
      env: { ...process.env, ARCH_MODEL_STATE_DIR: state },
    })
  for (const command of [
    ['init'],
    ['serve'],
    ['mcp'],
    ['open', '--no-browser'],
    ['setup', 'codex'],
    ['diagram', 'write'],
  ]) {
    const result = invoke(...command)
    expect(result.status, result.stderr).toBe(2)
    expect(JSON.parse(result.stdout).error.code).toBe('READ_ONLY')
  }
  expect(JSON.parse(invoke('init', '--preview').stdout).value.create).toBe(true)
  expect(JSON.parse(invoke('setup', 'codex', '--preview').stdout).value.applied).toBe(false)
  expect(JSON.parse(invoke('setup', 'codex', '--preview', '--project').stdout).value).toEqual(
    JSON.parse(invoke('setup', 'codex', '--preview').stdout).value,
  )
  expect(invoke('setup', 'codex', '--preview', '--project', '--user').status).toBe(2)
  expect(invoke('status', '--project').status).toBe(2)
  // R-13: distinguish a completed, empty check from a rejected request.
  const empty = invoke('check')
  expect(empty.status).toBe(1)
  expect(JSON.parse(empty.stdout)).toMatchObject({ ok: true, value: { passed: false, status: 'empty' } })
  const missing = invoke('check', '--proposal', 'absent')
  expect(missing.status).toBe(2)
  expect(JSON.parse(missing.stdout)).toMatchObject({ ok: false, error: { code: 'CANDIDATE_INVALID' } })
  expect(existsSync(ws.archRoot)).toBe(false)
  expect(existsSync(ws.runtime)).toBe(false)
})

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

const manager = process.env.npm_execpath
if (!manager || !manager.includes('pnpm')) throw new Error('Run via pnpm run test:package')
const root = mkdtempSync(join(tmpdir(), 'arch-model-dist-'))
const archive = resolve('.artifacts', 'arch-model.tgz')
mkdirSync('.artifacts', { recursive: true })
function run(args, options = {}) {
  return execFileSync(process.execPath, args, {
    windowsHide: true,
    encoding: 'utf8',
    stdio: 'pipe',
    ...options,
  })
}
try {
  run([manager, 'pack', '--out', archive])
  writeFileSync(join(root, 'package.json'), '{"private":true}')
  run([manager, 'add', '--ignore-scripts', '--prefer-offline', archive], { cwd: root, stdio: 'inherit' })
  const installed = join(root, 'node_modules', 'arch-model')
  assert.deepEqual(readdirSync(join(installed, 'docs')), ['cli.md'])
  for (const path of [
    'images/standalone-board.png',
    'LICENSE',
    'THIRD_PARTY.md',
    'skills/arch-evolve/SKILL.md',
  ]) {
    assert(existsSync(join(installed, path)), path + ' missing in package')
  }
  for (const path of [
    'integrations',
    'packages',
    'tests',
    'examples/battle-game/.arch/.evolve',
    'lib',
    'src',
    'data/skills',
    'cordis.patch.yml',
    'tsdown.config.ts',
    'tsconfig.client.json',
  ]) {
    assert(!existsSync(join(installed, path)), 'Unexpected package content: ' + path)
  }
  assert(existsSync(join(installed, 'dist', 'web', 'index.html')))
  const cli = (...args) =>
    JSON.parse(
      run([join(installed, 'dist', 'cli.js'), ...args, '--json'], {
        cwd: root,
        env: { ...process.env, ARCH_MODEL_STATE_DIR: join(root, 'state') },
      }),
    ).value
  const sample = join(installed, 'examples', 'battle-game')
  assert(cli('doctor', '--workspace', sample).renderer.ok)
  const result = cli('check', '--workspace', sample, '--offline')
  assert.equal(result.passed, true)
  assert.equal(result.scannedPaths.length, 7)
  for (const target of ['codex', 'claude', 'cursor', 'vscode', 'generic']) {
    const plan = cli('setup', target, '--preview', '--project', '--workspace', sample)
    assert.equal(plan.scope, 'project')
    assert.equal(plan.changes.length, 7, target)
    const skillsRoot = target === 'claude' ? '.claude/skills/' : '.agents/skills/'
    for (const skill of ['arch-modeling', 'arch-evolve', 'arch-review']) {
      for (const file of ['SKILL.md', 'references/method.md']) {
        assert(
          plan.changes.some((change) => change.path === skillsRoot + skill + '/' + file),
          target,
        )
      }
    }
  }
  mkdirSync(join(root, 'new project'))
  assert(cli('init', '--workspace', join(root, 'new project')).archRootId)
  if (process.argv.includes('--browser')) {
    run([resolve('node_modules/@playwright/test/cli.js'), 'test'], {
      stdio: 'inherit',
      env: { ...process.env, ARCH_MODEL_CLI: join(installed, 'dist', 'cli.js'), ARCH_MODEL_SAMPLE: sample },
    })
  }
  // Reinstall with no optional native packages. Inspection still works and
  // initialization must fail closed, without creating a .arch directory.
  const readonly = join(root, 'readonly')
  mkdirSync(readonly)
  writeFileSync(join(readonly, 'package.json'), '{"private":true}')
  run([manager, 'add', '--no-optional', '--ignore-scripts', '--prefer-offline', archive], {
    cwd: readonly,
    stdio: 'inherit',
  })
  const lite = join(readonly, 'node_modules', 'arch-model', 'dist', 'cli.js')
  const options = {
    cwd: readonly,
    env: { ...process.env, ARCH_MODEL_STATE_DIR: join(root, 'no-native-state') },
  }
  assert(JSON.parse(run([lite, 'check', '--offline', '--workspace', sample, '--json'], options)).value.passed)
  assert.throws(
    () => run([lite, 'init', '--json'], options),
    (e) => e.status === 4 && JSON.parse(e.stdout).error.code === 'LOCK_UNAVAILABLE',
  )
  assert(!existsSync(join(readonly, '.arch')))
  console.log('Packed CLI, prebuilt lock, setup templates and 7 offline diagrams verified:', archive)
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 })
}

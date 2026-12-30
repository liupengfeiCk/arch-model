import { build } from 'esbuild'
import { build as vite } from 'vite'
import { chmod, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
// Check direct imports before bundling, including types erased by esbuild.
const allowed = {
  contracts: /^(packages\/contracts\/|zod$)/,
  core: /^(packages\/(core|contracts)\/|src\/(annotations|git-diff|types|diagram-render-adapter)\.ts$|node:|zod$|js-yaml$|koffi$)/,
  web: /^(packages\/(web|contracts)\/|src\/ui\/svg-annotations\.ts$|integrations\/handoff\.ts$|react$|react-dom\/|lucide-react$|zod$)/,
  mcp: /^(packages\/(mcp|contracts)\/|@modelcontextprotocol\/sdk\/)/,
}
for (const [layer, rule] of Object.entries(allowed)) {
  const dir = 'packages/' + layer
  for (const file of await readdir(dir, { recursive: true })) {
    if (!/\.tsx?$/.test(file)) continue
    const path = dir + '/' + file.replaceAll('\\', '/')
    const source = await readFile(path, 'utf8')
    for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles) {
      const dependency = fileName.startsWith('.') ? posix.join(posix.dirname(path), fileName) : fileName
      if (!rule.test(dependency)) throw new Error('Invalid layer dependency: ' + path + ' -> ' + fileName)
    }
  }
}
await mkdir('dist', { recursive: true })
const bundle = await build({
  entryPoints: { main: 'packages/cli/main.ts', 'diagram-render-worker': 'src/diagram-render-worker.ts' },
  outdir: 'dist',
  bundle: true,
  splitting: false,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  packages: 'external',
  metafile: true,
})
// Keep the standalone runtime independent of the old host even through
// transitive imports in the shared parsers and rendering worker.
for (const input of Object.keys(bundle.metafile.inputs)) {
  if (
    input.startsWith('src/') &&
    !/^src\/(?:types|annotations|git-diff|diagram-render-adapter|diagram-render-worker)\.ts$/.test(input)
  )
    throw new Error('Unexpected legacy runtime dependency: ' + input)
}
for (const output of Object.values(bundle.metafile.outputs)) {
  for (const { path } of output.imports) {
    if (path.includes('@deepseek-ai/') || path.includes('cordis')) throw new Error('Host dependency: ' + path)
  }
}
await writeFile(
  'dist/cli.js',
  `#!/usr/bin/env node
const [major, minor, patch] = process.versions.node.split('.').map(Number)
if (!(major >= 26 || major === 24 && minor >= 15 || major === 22 && (minor > 22 || minor === 22 && patch >= 2))) {
  console.error('Arch Model requires Node.js ^22.22.2 || ^24.15.0 || >=26.0.0 (installed ' + process.version + ')')
  process.exit(4)
}
await import('./main.js')
`,
)
await chmod('dist/cli.js', 0o755)
await vite({
  root: 'packages/web',
  configFile: false,
  build: {
    outDir: '../../dist/web',
    emptyOutDir: true,
    target: 'es2022',
  },
})

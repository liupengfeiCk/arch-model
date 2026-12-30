/**
 * Self-contained build for dsh-harness-arch-model-bundle.
 *
 * Host half: bundle lib/types/index.js -> lib/index.js (ESM, node).
 * Client half: bundle lib/types/ui/index.js -> lib/client.js using the host
 * ModuleLoader closure-factory wrapper. The ArchWebView CSS module is compiled
 * by lightningcss into the client artifact's `meta().stylesheets`; no
 * intermediate CSS file or package `files` entry is required.
 */
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { transform } from 'lightningcss'
import { defineConfig, Rolldown, type UserConfig } from 'tsdown'

const id = 'dsh-harness-arch-model-bundle'
const root = dirname(fileURLToPath(import.meta.url))
const CSS_VIRTUAL_PREFIX = '\0arch-model-css:'
const CSS_VIRTUAL_SUFFIX = '.mjs'
const styleMarker = `/*__archModelStyles_${randomBytes(16).toString('hex')}__*/`

const CLIENT_EXTERNALS = new Set([
  'react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@deepseek-ai/cordis',
  'zod', '@tanstack/react-virtual',
  '@deepseek-ai/dsh-client-store', '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-primitives', '@deepseek-ai/dsh-client-ui-dockkit',
])

interface CompiledStyle { readonly path: string; readonly expression: string }
const styles = new Map<string, CompiledStyle>()

function isExternal(specifier: string): boolean {
  return CLIENT_EXTERNALS.has(specifier)
}

function isBare(specifier: string): boolean {
  return !specifier.startsWith('.') && !isAbsolute(specifier)
}

/** tsc emits JS under lib/types; a surviving CSS import still lives beside src/. */
function remapEmittedAsset(emitted: string): string {
  const marker = `${sep}lib${sep}types${sep}`
  const boundary = emitted.indexOf(marker)
  if (boundary < 0) return emitted
  return resolve(emitted.slice(0, boundary), 'src', emitted.slice(boundary + marker.length))
}


const SOURCE_MAP_REFERENCE = /\r?\n?\/\/# sourceMappingURL=[^\r\n]*\s*$/

/** Remove trailing sourceMappingURL references from published JS/declarations; maps stay local. */
async function stripSourceMapReferences(directory: string): Promise<void> {
  let entries
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  for (const entry of entries) {
    const path = resolve(directory, entry.name)
    if (entry.isDirectory()) {
      await stripSourceMapReferences(path)
      continue
    }
    if (!entry.isFile() || !(entry.name.endsWith('.js') || entry.name.endsWith('.d.ts'))) continue
    const code = await readFile(path, 'utf8')
    if (!SOURCE_MAP_REFERENCE.test(code)) continue
    await writeFile(path, code.replace(SOURCE_MAP_REFERENCE, '') + '\n')
  }
}

const nodeConfig: UserConfig = {
  name: id,
  entry: ['lib/types/index.js'],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: false,
  deps: {
    neverBundle: isBare,
    alwaysBundle: (specifier: string) => !isBare(specifier),
  },
}

const clientConfig: UserConfig = {
  name: `${id}/client`,
  entry: { client: 'lib/types/ui/index.js' },
  outDir: 'lib',
  format: 'cjs',
  platform: 'browser',
  dts: false,
  sourcemap: true,
  minify: { compress: false, mangle: false },
  clean: false,
  deps: {
    neverBundle: isExternal,
    alwaysBundle: (specifier: string) => !isExternal(specifier),
  },
  define: {
    'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
    'import.meta.env.MODE': JSON.stringify(process.env.NODE_ENV ?? 'production'),
    'import.meta.env': JSON.stringify({ MODE: process.env.NODE_ENV ?? 'production' }),
  },
  plugins: [
    {
      name: 'arch-model-css-modules',
      resolveId(source: string, importer: string | undefined) {
        if (!source.endsWith('.module.css')) return null
        const emitted = importer === undefined ? resolve(root, source) : resolve(dirname(importer), source)
        const absolute = existsSync(emitted) ? emitted : remapEmittedAsset(emitted)
        return CSS_VIRTUAL_PREFIX + absolute + CSS_VIRTUAL_SUFFIX
      },
      async load(virtualId: string) {
        if (!virtualId.startsWith(CSS_VIRTUAL_PREFIX) || !virtualId.endsWith(CSS_VIRTUAL_SUFFIX)) return null
        const file = virtualId.slice(CSS_VIRTUAL_PREFIX.length, -CSS_VIRTUAL_SUFFIX.length)
        const source = await readFile(file)
        const { code, exports } = transform({
          filename: file,
          code: source,
          cssModules: { pattern: '[hash]_[local]' },
          minify: true,
        })
        const classMap: Record<string, string> = {}
        for (const [local, exported] of Object.entries(exports ?? {})) classMap[local] = exported.name
        const path = relative(root, file).split(sep).join('/')
        styles.set(virtualId, { path, expression: JSON.stringify(code.toString()) })
        return { code: `export default ${JSON.stringify(classMap)};`, moduleSideEffects: 'no-treeshake' as const }
      },
    },
    {
      name: 'arch-model-style-factory',
      renderChunk(code: string, chunk: { modules: Record<string, unknown> }) {
        const marker = code.indexOf(styleMarker)
        if (marker < 0 || code.indexOf(styleMarker, marker + styleMarker.length) !== -1) {
          throw new Error(`arch-model: missing or repeated style marker in ${chunk ? 'client' : 'chunk'}`)
        }
        const resources = new Map<string, CompiledStyle>()
        for (const moduleId of Object.keys(chunk.modules)) {
          const style = styles.get(moduleId)
          if (style !== undefined) resources.set(style.path, style)
        }
        const expression = [...resources.values()]
          .map(style => `${JSON.stringify(style.path)}: { text: (context) => ${style.expression} }`)
          .join(',')
        const replacement = resources.size === 0 ? '' : `, meta: () => ({ stylesheets: {${expression}} })`
        const output = new Rolldown.RolldownMagicString(code)
        output.overwrite(marker, marker + styleMarker.length, replacement)
        return output
      },
    },
    {
      name: 'arch-model-strip-published-sourcemap-reference',
      async writeBundle() {
        await stripSourceMapReferences(resolve(root, 'lib'))
      },
    },
  ],
  outputOptions: {
    entryFileNames: 'client.js',
    banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(id)}, factory: (require) => {`,
    footer: `return module.exports; }${styleMarker} });`,
    intro: 'var module = { exports: {} }; var exports = module.exports;',
  },
}

export default defineConfig(({ env }) => {
  const face = env?.DSH_BUILD_FACE
  if (face === 'host') return [nodeConfig]
  if (face === 'client') return [clientConfig]
  if (face !== undefined) throw new Error(`tsdown: --env.DSH_BUILD_FACE must be host or client, received ${String(face)}`)
  return [nodeConfig, clientConfig]
})

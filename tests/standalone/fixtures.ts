import { afterEach } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { bind } from '../../packages/core/paths.ts'
const roots: string[] = []
export function put(path: string, data: string) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
}
export function fixture(seed: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'arch-model-'))
  roots.push(root)
  const project = join(root, '中文 项目'),
    state = join(root, 'state')
  mkdirSync(project)
  for (const [key, value] of Object.entries(seed)) put(join(project, '.arch', key), value)
  return { root, project, state, ws: bind(project, state) }
}
afterEach(() => {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

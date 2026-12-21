/**
 * Built-in `arch-modeling` skill provider (`ArchModelingGuide`).
 * Registers the packaged `SKILL.md` with DSH's skill registry using the same
 * bundled provider contract as `@deepseek-ai/dsh-skill-office`.
 * @module dsh-harness-arch-model-bundle/guide
 */

import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { isAbsolute, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import { BUNDLED_SKILL_RANK, type SkillCandidate } from '@deepseek-ai/dsh-skill'
import yaml from 'js-yaml'

const SKILL_NAME = 'arch-modeling'
const PROVIDER_NAME = 'dsh-harness-arch-model'

export interface ArchGuideConfig {
  /** Optional override directory containing `arch-modeling/SKILL.md`. */
  readonly skillRoot?: string
}

function parseSkill(raw: string, path: string): { description: string; content: string } {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
  if (frontmatter?.[1] === undefined) {
    throw new Error(`arch-model-guide: ${path} has no YAML frontmatter`)
  }
  const metadata = yaml.load(frontmatter[1])
  const description = typeof metadata === 'object' && metadata !== null && 'description' in metadata
    ? (metadata as { description?: unknown }).description
    : undefined
  if (typeof description !== 'string' || description.length === 0) {
    throw new Error(`arch-model-guide: ${path} has no description`)
  }
  return {
    description,
    content: raw.slice(frontmatter[0].length).trim(),
  }
}

type SkillRead =
  | { readonly kind: 'loaded'; readonly description: string; readonly content: string }
  | { readonly kind: 'failed'; readonly error: unknown; readonly persistent: boolean }

function persistentReadFailure(error: unknown): boolean {
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  return code === 'ENOENT' || code === 'ENOTDIR'
}

function resolveDefaultSkillRoot(): string {
  const candidates = [
    // Bundled runtime (`lib/types/guide.js` -> `../../data/skills`)
    fileURLToPath(new URL('../../data/skills/', import.meta.url)),
    // Direct source / Vitest (`src/guide.ts` -> `../data/skills`)
    fileURLToPath(new URL('../data/skills/', import.meta.url)),
  ]
  for (const dir of candidates) {
    if (existsSync(join(dir, SKILL_NAME, 'SKILL.md'))) return dir
  }
  return candidates[0]!
}

export const name = 'arch-model-guide'
export const inject = ['skills'] as const

export function apply(ctx: Context, config?: ArchGuideConfig): void {
  const skillRoot = config?.skillRoot ?? resolveDefaultSkillRoot()
  if (!isAbsolute(skillRoot)) {
    throw new Error('arch-model-guide: skillRoot must be an absolute directory')
  }

  const reportedFailures = new Map<string, string>()

  function failed(error: unknown, persistent: boolean): SkillRead {
    const failure = String(error)
    if (reportedFailures.get(SKILL_NAME) !== failure) {
      reportedFailures.set(SKILL_NAME, failure)
      ctx.logger.warn(`arch-model-guide: skill "${SKILL_NAME}" is unavailable: ${failure}`)
    }
    return { kind: 'failed', error, persistent }
  }

  async function readSkill(signal: AbortSignal | undefined): Promise<SkillRead> {
    const path = join(skillRoot, SKILL_NAME, 'SKILL.md')
    let raw: string
    try {
      raw = await readFile(path, { encoding: 'utf8', signal })
    } catch (error) {
      if (signal?.aborted === true) throw error
      return failed(error, persistentReadFailure(error))
    }
    try {
      const parsed = parseSkill(raw, path)
      reportedFailures.delete(SKILL_NAME)
      return { kind: 'loaded', ...parsed }
    } catch (error) {
      return failed(error, true)
    }
  }

  const dispose = ctx.skills.registerProvider(control => ({
    name: PROVIDER_NAME,
    async list(options) {
      const read = await readSkill(options.signal)
      const candidates: SkillCandidate[] = []
      if (read.kind === 'loaded') {
        const directory = join(skillRoot, SKILL_NAME)
        candidates.push({
          name: SKILL_NAME,
          description: read.description,
          invocation: { modelInvocable: true, userInvocable: true },
          provider: PROVIDER_NAME,
          source: 'bundled',
          rank: BUNDLED_SKILL_RANK,
          resourceBase: { kind: 'directory', path: directory.split(sep).join('/') },
          locator: join(directory, 'SKILL.md'),
        })
      }
      return {
        candidates,
        complete: read.kind === 'loaded' || read.persistent,
      }
    },
    async get(candidate, options) {
      if (candidate.name !== SKILL_NAME) return undefined
      const { rank: _rank, locator: _locator, ...summary } = candidate
      const read = await readSkill(options.signal)
      if (read.kind === 'failed') {
        if (!read.persistent) throw read.error
        control.invalidate()
        return undefined
      }
      return { ...summary, content: read.content }
    },
  }))

  ctx.effect(() => dispose)
}

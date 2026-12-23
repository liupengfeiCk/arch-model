/**
 * Built-in architecture skill provider (`ArchModelingGuide`).
 * Registers packaged skills (`arch-modeling` and `arch-evolve`) with DSH's skill
 * registry using the same bundled provider contract as `@deepseek-ai/dsh-skill-office`.
 * @module dsh-harness-arch-model-bundle/guide
 */

import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { isAbsolute, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import { BUNDLED_SKILL_RANK, type SkillCandidate } from '@deepseek-ai/dsh-skill'
import yaml from 'js-yaml'

const SKILL_NAMES = ['arch-modeling', 'arch-evolve'] as const
type BundledSkillName = (typeof SKILL_NAMES)[number]

const PROVIDER_NAME = 'dsh-harness-arch-model'

export interface ArchGuideConfig {
  /** Optional override directory containing `<skill-name>/SKILL.md`. */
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

function isBundledSkillName(name: string): name is BundledSkillName {
  return (SKILL_NAMES as readonly string[]).includes(name)
}

function resolveDefaultSkillRoot(): string {
  const candidates = [
    // Bundled runtime (`lib/types/guide.js` -> `../../data/skills`)
    fileURLToPath(new URL('../../data/skills/', import.meta.url)),
    // Direct source / Vitest (`src/guide.ts` -> `../data/skills`)
    fileURLToPath(new URL('../data/skills/', import.meta.url)),
  ]
  for (const dir of candidates) {
    if (existsSync(join(dir, SKILL_NAMES[0], 'SKILL.md'))) return dir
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

  function failed(skillName: string, error: unknown, persistent: boolean): SkillRead {
    const failure = String(error)
    if (reportedFailures.get(skillName) !== failure) {
      reportedFailures.set(skillName, failure)
      ctx.logger.warn(`arch-model-guide: skill "${skillName}" is unavailable: ${failure}`)
    }
    return { kind: 'failed', error, persistent }
  }

  async function readSkill(skillName: BundledSkillName, signal: AbortSignal | undefined): Promise<SkillRead> {
    const path = join(skillRoot, skillName, 'SKILL.md')
    let raw: string
    try {
      raw = await readFile(path, { encoding: 'utf8', signal })
    } catch (error) {
      if (signal?.aborted === true) throw error
      return failed(skillName, error, persistentReadFailure(error))
    }
    try {
      const parsed = parseSkill(raw, path)
      reportedFailures.delete(skillName)
      return { kind: 'loaded', ...parsed }
    } catch (error) {
      return failed(skillName, error, true)
    }
  }

  const dispose = ctx.skills.registerProvider(control => ({
    name: PROVIDER_NAME,
    async list(options) {
      const candidates: SkillCandidate[] = []
      let complete = true

      for (const skillName of SKILL_NAMES) {
        const read = await readSkill(skillName, options.signal)
        if (read.kind === 'loaded') {
          const directory = join(skillRoot, skillName)
          candidates.push({
            name: skillName,
            description: read.description,
            invocation: { modelInvocable: true, userInvocable: true },
            provider: PROVIDER_NAME,
            source: 'bundled',
            rank: BUNDLED_SKILL_RANK,
            resourceBase: { kind: 'directory', path: directory.split(sep).join('/') },
            locator: join(directory, 'SKILL.md'),
          })
        } else if (!read.persistent) {
          complete = false
        }
      }

      return { candidates, complete }
    },
    async get(candidate, options) {
      if (!isBundledSkillName(candidate.name)) return undefined
      const { rank: _rank, locator: _locator, ...summary } = candidate
      const read = await readSkill(candidate.name, options.signal)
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

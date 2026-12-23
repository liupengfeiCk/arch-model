/**
 * Built-in architecture skill provider (`ArchModelingGuide`).
 * Registers packaged skills (`arch-modeling` and `arch-evolve`) with DSH's skill
 * registry using the same bundled provider contract as `@deepseek-ai/dsh-skill-office`.
 * @module dsh-harness-arch-model-bundle/guide
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUNDLED_SKILL_RANK } from '@deepseek-ai/dsh-skill';
import yaml from 'js-yaml';
const SKILL_NAMES = ['arch-modeling', 'arch-evolve'];
const PROVIDER_NAME = 'dsh-harness-arch-model';
function parseSkill(raw, path) {
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw);
    if (frontmatter?.[1] === undefined) {
        throw new Error(`arch-model-guide: ${path} has no YAML frontmatter`);
    }
    const metadata = yaml.load(frontmatter[1]);
    const description = typeof metadata === 'object' && metadata !== null && 'description' in metadata
        ? metadata.description
        : undefined;
    if (typeof description !== 'string' || description.length === 0) {
        throw new Error(`arch-model-guide: ${path} has no description`);
    }
    return {
        description,
        content: raw.slice(frontmatter[0].length).trim(),
    };
}
function persistentReadFailure(error) {
    const code = error instanceof Error && 'code' in error ? error.code : undefined;
    return code === 'ENOENT' || code === 'ENOTDIR';
}
function isBundledSkillName(name) {
    return SKILL_NAMES.includes(name);
}
function resolveDefaultSkillRoot() {
    const candidates = [
        // Bundled runtime (`lib/types/guide.js` -> `../../data/skills`)
        fileURLToPath(new URL('../../data/skills/', import.meta.url)),
        // Direct source / Vitest (`src/guide.ts` -> `../data/skills`)
        fileURLToPath(new URL('../data/skills/', import.meta.url)),
    ];
    for (const dir of candidates) {
        if (existsSync(join(dir, SKILL_NAMES[0], 'SKILL.md')))
            return dir;
    }
    return candidates[0];
}
export const name = 'arch-model-guide';
export const inject = ['skills'];
export function apply(ctx, config) {
    const skillRoot = config?.skillRoot ?? resolveDefaultSkillRoot();
    if (!isAbsolute(skillRoot)) {
        throw new Error('arch-model-guide: skillRoot must be an absolute directory');
    }
    const reportedFailures = new Map();
    function failed(skillName, error, persistent) {
        const failure = String(error);
        if (reportedFailures.get(skillName) !== failure) {
            reportedFailures.set(skillName, failure);
            ctx.logger.warn(`arch-model-guide: skill "${skillName}" is unavailable: ${failure}`);
        }
        return { kind: 'failed', error, persistent };
    }
    async function readSkill(skillName, signal) {
        const path = join(skillRoot, skillName, 'SKILL.md');
        let raw;
        try {
            raw = await readFile(path, { encoding: 'utf8', signal });
        }
        catch (error) {
            if (signal?.aborted === true)
                throw error;
            return failed(skillName, error, persistentReadFailure(error));
        }
        try {
            const parsed = parseSkill(raw, path);
            reportedFailures.delete(skillName);
            return { kind: 'loaded', ...parsed };
        }
        catch (error) {
            return failed(skillName, error, true);
        }
    }
    const dispose = ctx.skills.registerProvider(control => ({
        name: PROVIDER_NAME,
        async list(options) {
            const candidates = [];
            let complete = true;
            for (const skillName of SKILL_NAMES) {
                const read = await readSkill(skillName, options.signal);
                if (read.kind === 'loaded') {
                    const directory = join(skillRoot, skillName);
                    candidates.push({
                        name: skillName,
                        description: read.description,
                        invocation: { modelInvocable: true, userInvocable: true },
                        provider: PROVIDER_NAME,
                        source: 'bundled',
                        rank: BUNDLED_SKILL_RANK,
                        resourceBase: { kind: 'directory', path: directory.split(sep).join('/') },
                        locator: join(directory, 'SKILL.md'),
                    });
                }
                else if (!read.persistent) {
                    complete = false;
                }
            }
            return { candidates, complete };
        },
        async get(candidate, options) {
            if (!isBundledSkillName(candidate.name))
                return undefined;
            const { rank: _rank, locator: _locator, ...summary } = candidate;
            const read = await readSkill(candidate.name, options.signal);
            if (read.kind === 'failed') {
                if (!read.persistent)
                    throw read.error;
                control.invalidate();
                return undefined;
            }
            return { ...summary, content: read.content };
        },
    }));
    ctx.effect(() => dispose);
}
//# sourceMappingURL=guide.js.map
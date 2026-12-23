/**
 * Proposal sandbox and sparse overlay deep module.
 *
 * Owns candidate lookup/validation, sparse overlay reads, copy-on-write
 * writes, deleted-diagram bookkeeping, single-contract proposal metadata and
 * sandbox cleanup. Callers see effective diagrams/tree state and summaries;
 * sandbox paths and sparse bookkeeping stay private.
 *
 * @module dsh-harness-arch-model-bundle/proposal-overlay
 */
import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import yaml from 'js-yaml';
import { countOpenAnnotations, stripAnnotationLines } from "./annotations.js";
import { computeDiagramDiff } from "./git-diff.js";
import { normalizeArchRelativePath } from "./store.js";
import { ARCH_DIR_NAME, ArchNotFoundError, ArchPathError, EVOLVE_DIR_NAME, } from "./types.js";
export const PROPOSAL_META_FILE = 'proposal.yml';
const LIFECYCLE_RECORD_FILE = '.lifecycle.json';
const PROPOSAL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const STRATEGIES = ['localize', 'model-shift', 'refine-and-shift'];
const VERDICTS = ['pending', 'keep', 'cut', 'discuss'];
const STATUSES = ['draft', 'approved'];
export class ProposalMetadataError extends Error {
    code = 'ARCH_PROPOSAL_METADATA_INVALID';
    constructor(message) {
        super(message);
        this.name = 'ProposalMetadataError';
    }
}
function isMissingError(err) {
    const code = err instanceof Error && 'code' in err ? err.code : undefined;
    return code === 'ENOENT' || code === 'ENOTDIR';
}
function isInsideRoot(rootPath, targetPath) {
    const rel = relative(rootPath, targetPath);
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}
function isPlainObject(raw) {
    return typeof raw === 'object' && raw !== null && !Array.isArray(raw);
}
function hashDiagramBody(content) {
    return createHash('sha256').update(stripAnnotationLines(content)).digest('hex');
}
function countAddedNodes(diff) {
    return diff.nodes.filter(node => node.status === 'added').length;
}
/** Validate and normalize a proposal directory identifier under `.arch/.evolve/`. */
export function normalizeProposalId(raw) {
    const clean = raw.trim();
    if (!PROPOSAL_ID_RE.test(clean) || clean === '.' || clean === '..') {
        throw new ArchPathError(`Invalid evolution proposal id: ${JSON.stringify(raw)}`);
    }
    return clean;
}
function defaultMetadata(id) {
    return {
        title: id,
        status: 'draft',
        strategy: 'model-shift',
        scope: [],
        summary: '',
        complexity: {
            eliminatedAccidental: [],
            localizedEssential: [],
            newAbstractions: [],
        },
        edgeDecisions: [],
        deletedDiagrams: [],
    };
}
function metadataFailure(field, expected) {
    return new ProposalMetadataError(`Proposal metadata field "${field}" ${expected}.`);
}
function readOptionalString(raw, field, fallback = '') {
    if (raw === undefined || raw === null)
        return fallback;
    if (typeof raw !== 'string')
        throw metadataFailure(field, 'must be a string');
    return raw.trim();
}
function readStrictStringList(raw, field) {
    if (raw === undefined || raw === null)
        return [];
    if (!Array.isArray(raw))
        throw metadataFailure(field, 'must be a list of strings');
    return raw.map((item, index) => {
        if (typeof item !== 'string') {
            throw metadataFailure(`${field}[${index}]`, 'must be a string');
        }
        const value = item.trim();
        if (value.length === 0) {
            throw metadataFailure(`${field}[${index}]`, 'must not be empty');
        }
        return value;
    });
}
function readOptionalEnum(raw, field, allowed, fallback) {
    if (raw === undefined || raw === null)
        return fallback;
    if (typeof raw !== 'string' || !allowed.includes(raw)) {
        throw metadataFailure(field, `must be one of ${allowed.join(' | ')}`);
    }
    return raw;
}
function parseEdgeDecisions(raw) {
    if (raw === undefined || raw === null)
        return [];
    if (!Array.isArray(raw))
        throw metadataFailure('edgeDecisions', 'must be a list');
    const decisions = [];
    const seenIds = new Set();
    raw.forEach((item, index) => {
        const prefix = `edgeDecisions[${index}]`;
        if (!isPlainObject(item))
            throw metadataFailure(prefix, 'must be an object');
        const idRaw = item.id;
        if (typeof idRaw !== 'string' || idRaw.trim().length === 0) {
            throw metadataFailure(`${prefix}.id`, 'must be a non-empty string');
        }
        const id = idRaw.trim();
        if (seenIds.has(id))
            throw metadataFailure(`${prefix}.id`, `duplicates edge decision "${id}"`);
        seenIds.add(id);
        const diagramRaw = item.diagram;
        if (typeof diagramRaw !== 'string' || diagramRaw.trim().length === 0) {
            throw metadataFailure(`${prefix}.diagram`, 'must be a non-empty .mmd path');
        }
        const diagram = normalizeArchRelativePath(diagramRaw);
        if (!Array.isArray(item.targets)) {
            throw metadataFailure(`${prefix}.targets`, 'must be a list of strings');
        }
        const targets = item.targets.map((target, targetIndex) => {
            if (typeof target !== 'string') {
                throw metadataFailure(`${prefix}.targets[${targetIndex}]`, 'must be a string');
            }
            const value = target.trim();
            if (value.length === 0) {
                throw metadataFailure(`${prefix}.targets[${targetIndex}]`, 'must not be empty');
            }
            return value;
        });
        const ruleRaw = item.rule;
        const costRaw = item.cost;
        if (typeof ruleRaw !== 'string' || ruleRaw.trim().length === 0) {
            throw metadataFailure(`${prefix}.rule`, 'must be a non-empty string');
        }
        if (typeof costRaw !== 'string' || costRaw.trim().length === 0) {
            throw metadataFailure(`${prefix}.cost`, 'must be a non-empty string');
        }
        decisions.push({
            id,
            diagram,
            targets,
            rule: ruleRaw.trim(),
            cost: costRaw.trim(),
            verdict: readOptionalEnum(item.verdict, `${prefix}.verdict`, VERDICTS, 'pending'),
        });
    });
    return decisions;
}
function parseDeletedDiagrams(raw) {
    const values = readStrictStringList(raw, 'deletedDiagrams');
    const out = [];
    const seen = new Set();
    for (const value of values) {
        const clean = normalizeArchRelativePath(value);
        if (!seen.has(clean)) {
            seen.add(clean);
            out.push(clean);
        }
    }
    return out;
}
function parseProposalMetadata(id, raw) {
    if (raw === undefined || raw === null)
        return defaultMetadata(id);
    if (!isPlainObject(raw)) {
        throw new ProposalMetadataError('Proposal metadata must be a YAML mapping of contract fields.');
    }
    const titleRaw = raw.title;
    let title;
    if (titleRaw === undefined || titleRaw === null)
        title = id;
    else if (typeof titleRaw === 'string' && titleRaw.trim().length > 0)
        title = titleRaw.trim();
    else
        throw metadataFailure('title', 'must be a non-empty string');
    const complexityRaw = raw.complexity;
    if (complexityRaw !== undefined && complexityRaw !== null && !isPlainObject(complexityRaw)) {
        throw metadataFailure('complexity', 'must be an object');
    }
    const complexityObj = isPlainObject(complexityRaw) ? complexityRaw : {};
    return {
        title,
        status: readOptionalEnum(raw.status, 'status', STATUSES, 'draft'),
        strategy: readOptionalEnum(raw.strategy, 'strategy', STRATEGIES, 'model-shift'),
        scope: readStrictStringList(raw.scope, 'scope'),
        summary: readOptionalString(raw.summary, 'summary'),
        complexity: {
            eliminatedAccidental: readStrictStringList(complexityObj.eliminatedAccidental, 'complexity.eliminatedAccidental'),
            localizedEssential: readStrictStringList(complexityObj.localizedEssential, 'complexity.localizedEssential'),
            newAbstractions: readStrictStringList(complexityObj.newAbstractions, 'complexity.newAbstractions'),
        },
        edgeDecisions: parseEdgeDecisions(raw.edgeDecisions),
        deletedDiagrams: parseDeletedDiagrams(raw.deletedDiagrams),
    };
}
function resolveEvolveRoot(archRoot) {
    return join(resolve(archRoot), EVOLVE_DIR_NAME);
}
async function isRealDirectory(path) {
    try {
        const info = await lstat(path);
        return !info.isSymbolicLink() && info.isDirectory();
    }
    catch (err) {
        if (isMissingError(err))
            return false;
        throw err;
    }
}
async function resolveExistingProposalDir(archRoot, rawProposalId) {
    const id = normalizeProposalId(rawProposalId);
    const evolveRoot = resolveEvolveRoot(archRoot);
    const dir = resolve(evolveRoot, id);
    if (!isInsideRoot(evolveRoot, dir)) {
        throw new ArchPathError(`Evolution proposal escapes ${EVOLVE_DIR_NAME}/: ${id}`);
    }
    if (!(await isRealDirectory(archRoot)) || !(await isRealDirectory(evolveRoot))) {
        throw new ArchNotFoundError(`Evolution proposal not found: ${id}`);
    }
    try {
        const info = await lstat(dir);
        if (info.isSymbolicLink() || !info.isDirectory()) {
            throw new ArchNotFoundError(`Evolution proposal not found: ${id}`);
        }
        const [evolveReal, dirReal] = await Promise.all([realpath(evolveRoot), realpath(dir)]);
        if (!isInsideRoot(evolveReal, dirReal)) {
            throw new ArchPathError(`Evolution proposal symlink escapes ${EVOLVE_DIR_NAME}/: ${id}`);
        }
        return { id, dir: dirReal };
    }
    catch (err) {
        if (err instanceof ArchNotFoundError || err instanceof ArchPathError)
            throw err;
        if (isMissingError(err)) {
            throw new ArchNotFoundError(`Evolution proposal not found: ${id}`);
        }
        throw err;
    }
}
async function readMetadataFromDir(proposalDir, id) {
    let raw;
    try {
        raw = await readFile(join(proposalDir, PROPOSAL_META_FILE), 'utf8');
    }
    catch (err) {
        if (isMissingError(err))
            return defaultMetadata(id);
        throw err;
    }
    let loaded;
    try {
        loaded = yaml.load(raw);
    }
    catch {
        throw new ProposalMetadataError(`Invalid proposal metadata YAML in "${id}".`);
    }
    return parseProposalMetadata(id, loaded);
}
async function writeMetadata(proposalDir, meta, overrides = {}) {
    const edgeDecisions = overrides.edgeDecisions ?? meta.edgeDecisions;
    const nextObj = {
        title: meta.title,
        status: overrides.status ?? meta.status,
        strategy: meta.strategy,
        scope: [...meta.scope],
        summary: meta.summary,
        complexity: {
            eliminatedAccidental: [...meta.complexity.eliminatedAccidental],
            localizedEssential: [...meta.complexity.localizedEssential],
            newAbstractions: [...meta.complexity.newAbstractions],
        },
        edgeDecisions: edgeDecisions.map(decision => ({
            id: decision.id,
            diagram: decision.diagram,
            targets: [...decision.targets],
            rule: decision.rule,
            cost: decision.cost,
            verdict: decision.verdict,
        })),
        deletedDiagrams: [...meta.deletedDiagrams],
    };
    await writeFile(join(proposalDir, PROPOSAL_META_FILE), yaml.dump(nextObj, { lineWidth: 120, noRefs: true }), 'utf8');
}
class FormalReadFailure extends Error {
    reason;
    constructor(reason) {
        super(reason instanceof Error ? reason.message : String(reason));
        this.reason = reason;
        this.name = 'FormalReadFailure';
    }
}
async function ensureSandboxTarget(dir, cleanPath) {
    const targetAbs = resolve(dir, ...cleanPath.split('/'));
    if (!isInsideRoot(dir, targetAbs)) {
        throw new ArchPathError(`Proposal diagram path escapes sandbox: ${cleanPath}`);
    }
    const dirReal = await realpath(dir);
    let cursor = dir;
    const segments = cleanPath.split('/');
    for (let index = 0; index < segments.length; index += 1) {
        cursor = join(cursor, segments[index]);
        try {
            const info = await lstat(cursor);
            if (info.isSymbolicLink()) {
                throw new ArchPathError(`Proposal diagram path must not contain symlinks: ${cleanPath}`);
            }
            const real = await realpath(cursor);
            if (!isInsideRoot(dirReal, real)) {
                throw new ArchPathError(`Proposal diagram path escapes sandbox: ${cleanPath}`);
            }
            if (index < segments.length - 1 && !info.isDirectory()) {
                throw new ArchPathError(`Proposal diagram parent is not a directory: ${cleanPath}`);
            }
        }
        catch (err) {
            if (isMissingError(err))
                break;
            throw err;
        }
    }
    return targetAbs;
}
/**
 * Candidate sandbox & sparse overlay deep module.
 */
export class ProposalOverlay {
    store;
    reviewCount;
    constructor(store, reviewCount) {
        this.store = store;
        this.reviewCount = reviewCount;
    }
    /** Resolve the workspace root for a candidate lifecycle target. */
    async resolveWorkspaceRoot(target, signal) {
        return await this.store.resolveWorkspaceRoot(target, signal);
    }
    /** Resolve the modeling root for a candidate lifecycle target. */
    async resolveTreeRoot(workspaceRoot) {
        return await this.store.resolveTreeRoot(workspaceRoot);
    }
    /** Enumerate formal diagram files for candidate convergence checks. */
    async listFiles(rootDir) {
        return await this.store.listFiles(rootDir);
    }
    async readMetadata(archRoot, rawProposalId) {
        const { id, dir } = await resolveExistingProposalDir(archRoot, rawProposalId);
        return await readMetadataFromDir(dir, id);
    }
    async readLifecycleRecord(archRoot, rawProposalId) {
        const { dir } = await resolveExistingProposalDir(archRoot, rawProposalId);
        let raw;
        try {
            raw = await readFile(join(dir, LIFECYCLE_RECORD_FILE), 'utf8');
        }
        catch (err) {
            if (isMissingError(err))
                return undefined;
            throw err;
        }
        let parsed;
        try {
            parsed = JSON.parse(raw);
        }
        catch {
            return undefined;
        }
        if (!isPlainObject(parsed))
            return undefined;
        const phase = parsed.phase;
        if (phase !== 'approved' && phase !== 'converging')
            return undefined;
        const approvedFingerprint = typeof parsed.approvedFingerprint === 'string'
            ? parsed.approvedFingerprint
            : undefined;
        return {
            phase,
            ...(approvedFingerprint !== undefined ? { approvedFingerprint } : {}),
        };
    }
    async writeLifecycleRecord(archRoot, rawProposalId, record) {
        const { dir } = await resolveExistingProposalDir(archRoot, rawProposalId);
        await writeFile(join(dir, LIFECYCLE_RECORD_FILE), JSON.stringify({
            phase: record.phase,
            ...(record.approvedFingerprint !== undefined
                ? { approvedFingerprint: record.approvedFingerprint }
                : {}),
        }), 'utf8');
    }
    async listProposals(archRoot, baseFiles) {
        const evolveRoot = resolveEvolveRoot(archRoot);
        if (!(await isRealDirectory(archRoot)) || !(await isRealDirectory(evolveRoot)))
            return [];
        let entries;
        try {
            entries = await readdir(evolveRoot, { withFileTypes: true });
        }
        catch (err) {
            if (isMissingError(err))
                return [];
            throw err;
        }
        const candidateIds = entries
            .filter(entry => entry.isDirectory() && !entry.name.startsWith('.') && PROPOSAL_ID_RE.test(entry.name))
            .map(entry => entry.name)
            .sort((a, b) => a.localeCompare(b));
        const summaries = [];
        for (const id of candidateIds) {
            try {
                const snapshot = await this.computeSnapshot(archRoot, id, baseFiles);
                summaries.push(snapshot.summary);
            }
            catch (err) {
                if (err instanceof ArchNotFoundError)
                    continue;
                if (err instanceof FormalReadFailure)
                    throw err.reason;
                if (err instanceof ProposalMetadataError || err instanceof ArchPathError)
                    throw err;
                // A candidate whose overlay file is transiently unreadable is omitted
                // from the overview; selecting it explicitly falls back to formal.
                continue;
            }
        }
        return summaries;
    }
    async inspectSummary(archRoot, rawProposalId, baseFiles) {
        const effectiveBase = baseFiles ?? await this.store.listFiles(archRoot);
        try {
            const snapshot = await this.computeSnapshot(archRoot, rawProposalId, effectiveBase);
            return snapshot.summary;
        }
        catch (err) {
            if (err instanceof FormalReadFailure)
                throw err.reason;
            throw err;
        }
    }
    async inspectConvergence(archRoot, rawProposalId, baseFiles) {
        const effectiveBase = baseFiles ?? await this.store.listFiles(archRoot);
        try {
            const snapshot = await this.computeSnapshot(archRoot, rawProposalId, effectiveBase);
            return { summary: snapshot.summary, fingerprint: snapshot.fingerprint };
        }
        catch (err) {
            if (err instanceof FormalReadFailure)
                throw err.reason;
            throw err;
        }
    }
    async readTreeState(archRoot, rawProposalId, baseFiles) {
        let resolved;
        try {
            resolved = await resolveExistingProposalDir(archRoot, rawProposalId);
        }
        catch (err) {
            if (err instanceof ArchPathError || err instanceof ArchNotFoundError) {
                return { selected: 'formal', candidateInvalid: true };
            }
            return { selected: 'formal', candidateCleared: true };
        }
        let meta;
        try {
            meta = await readMetadataFromDir(resolved.dir, resolved.id);
        }
        catch (err) {
            if (err instanceof ProposalMetadataError || err instanceof ArchPathError)
                throw err;
            return { selected: 'formal', candidateCleared: true };
        }
        let proposalFiles;
        try {
            proposalFiles = await this.store.listFiles(resolved.dir);
        }
        catch (err) {
            if (isMissingError(err))
                return { selected: 'formal', candidateInvalid: true };
            return { selected: 'formal', candidateCleared: true };
        }
        let snapshot;
        try {
            snapshot = await this.buildSnapshot(archRoot, resolved.id, resolved.dir, meta, proposalFiles, baseFiles);
        }
        catch (err) {
            if (err instanceof FormalReadFailure)
                throw err.reason;
            if (err instanceof ProposalMetadataError)
                throw err;
            if (err instanceof ArchPathError)
                return { selected: 'formal', candidateInvalid: true };
            return { selected: 'formal', candidateCleared: true };
        }
        return {
            selected: 'candidate',
            proposalId: resolved.id,
            summary: snapshot.summary,
            files: snapshot.files,
            contents: snapshot.contents,
            statuses: snapshot.fileStatuses,
        };
    }
    async readDiagram(archRoot, rawProposalId, relativePath) {
        const cleanPath = normalizeArchRelativePath(relativePath);
        let resolved;
        try {
            resolved = await resolveExistingProposalDir(archRoot, rawProposalId);
        }
        catch (err) {
            if (err instanceof ArchPathError || err instanceof ArchNotFoundError) {
                return await this.fallbackFormalDiagram(archRoot, cleanPath, 'candidateInvalid');
            }
            return await this.fallbackFormalDiagram(archRoot, cleanPath, 'candidateCleared');
        }
        let meta;
        try {
            meta = await readMetadataFromDir(resolved.dir, resolved.id);
        }
        catch (err) {
            if (err instanceof ProposalMetadataError || err instanceof ArchPathError)
                throw err;
            return await this.fallbackFormalDiagram(archRoot, cleanPath, 'candidateCleared');
        }
        try {
            const candidate = await this.resolveCandidateDiagram(archRoot, resolved.id, resolved.dir, meta, cleanPath, 'selection');
            return {
                selected: 'candidate',
                proposalId: resolved.id,
                mermaid: candidate.mermaid,
                proposalStatus: candidate.proposalStatus,
                ...(candidate.diff !== undefined ? { diff: candidate.diff } : {}),
            };
        }
        catch (err) {
            if (err instanceof ProposalMetadataError)
                throw err;
            if (err instanceof ArchPathError) {
                return await this.fallbackFormalDiagram(archRoot, cleanPath, 'candidateInvalid');
            }
            if (err instanceof ArchNotFoundError) {
                if (err.message.startsWith('Diagram not found in proposal'))
                    throw err;
                return await this.fallbackFormalDiagram(archRoot, cleanPath, 'candidateInvalid');
            }
            if (err instanceof FormalReadFailure)
                throw err.reason;
            return await this.fallbackFormalDiagram(archRoot, cleanPath, 'candidateCleared');
        }
    }
    /**
     * Strict candidate read used by write paths: an invalid/missing candidate
     * fails instead of falling back to formal.
     */
    async readCandidateDiagram(archRoot, rawProposalId, relativePath) {
        const cleanPath = normalizeArchRelativePath(relativePath);
        const { id, dir } = await resolveExistingProposalDir(archRoot, rawProposalId);
        const meta = await readMetadataFromDir(dir, id);
        return await this.resolveCandidateDiagram(archRoot, id, dir, meta, cleanPath, 'strict');
    }
    async writeDiagram(archRoot, rawProposalId, relativePath, mermaid) {
        const cleanPath = normalizeArchRelativePath(relativePath);
        const { dir } = await resolveExistingProposalDir(archRoot, rawProposalId);
        const targetAbs = await ensureSandboxTarget(dir, cleanPath);
        await mkdir(dirname(targetAbs), { recursive: true });
        const dirReal = await realpath(dir);
        const parentReal = await realpath(dirname(targetAbs));
        if (parentReal !== dirReal && !isInsideRoot(dirReal, parentReal)) {
            throw new ArchPathError(`Proposal diagram path escapes sandbox: ${cleanPath}`);
        }
        await writeFile(targetAbs, mermaid, 'utf8');
    }
    async setEdgeVerdict(archRoot, rawProposalId, edgeId, verdict, baseFiles) {
        const { id, dir } = await resolveExistingProposalDir(archRoot, rawProposalId);
        const meta = await readMetadataFromDir(dir, id);
        const cleanEdgeId = edgeId.trim();
        const index = meta.edgeDecisions.findIndex(decision => decision.id === cleanEdgeId);
        if (index === -1) {
            throw new ArchNotFoundError(`Edge decision "${cleanEdgeId}" not found in proposal "${id}".`);
        }
        const updated = meta.edgeDecisions.map((decision, decisionIndex) => (decisionIndex === index ? { ...decision, verdict } : decision));
        await writeMetadata(dir, meta, { edgeDecisions: updated });
        return await this.inspectSummary(archRoot, id, baseFiles);
    }
    async updateStatus(archRoot, rawProposalId, status) {
        const { id, dir } = await resolveExistingProposalDir(archRoot, rawProposalId);
        const meta = await readMetadataFromDir(dir, id);
        await writeMetadata(dir, meta, { status });
    }
    async cleanupSiblings(archRoot, keepProposalId) {
        const id = normalizeProposalId(keepProposalId);
        const evolveRoot = resolveEvolveRoot(archRoot);
        let entries;
        try {
            entries = await readdir(evolveRoot, { withFileTypes: true });
        }
        catch (err) {
            if (isMissingError(err))
                return [];
            throw err;
        }
        const discarded = [];
        const failures = [];
        for (const entry of entries) {
            if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === id)
                continue;
            if (!PROPOSAL_ID_RE.test(entry.name))
                continue;
            const siblingDir = resolve(evolveRoot, entry.name);
            if (!isInsideRoot(evolveRoot, siblingDir))
                continue;
            try {
                await rm(siblingDir, { recursive: true, force: true });
                discarded.push(entry.name);
            }
            catch (err) {
                failures.push(err instanceof Error ? err : new Error(String(err)));
            }
        }
        if (failures.length > 0) {
            const error = new Error(`Failed to clean ${failures.length} unchosen sibling proposal(s): ${failures.map(item => item.message).join('; ')}`);
            throw error;
        }
        discarded.sort((a, b) => a.localeCompare(b));
        return discarded;
    }
    async cleanupProposal(archRoot, rawProposalId) {
        const evolveRoot = resolveEvolveRoot(archRoot);
        if (rawProposalId === undefined || rawProposalId.trim().length === 0) {
            await rm(evolveRoot, { recursive: true, force: true });
            return;
        }
        const { dir } = await resolveExistingProposalDir(archRoot, rawProposalId);
        await rm(dir, { recursive: true, force: true });
        let remaining;
        try {
            remaining = await readdir(evolveRoot);
        }
        catch (err) {
            if (isMissingError(err))
                return;
            throw err;
        }
        if (remaining.filter(name => !name.startsWith('.')).length === 0) {
            await rm(evolveRoot, { recursive: true, force: true });
        }
    }
    async fallbackFormalDiagram(archRoot, cleanPath, marker) {
        const mermaid = await this.store.read(archRoot, cleanPath);
        return {
            selected: 'formal',
            mermaid,
            ...(marker === 'candidateInvalid'
                ? { candidateInvalid: true }
                : { candidateCleared: true }),
        };
    }
    async resolveCandidateDiagram(archRoot, id, dir, meta, cleanPath, mode) {
        let proposalContent = null;
        try {
            proposalContent = await this.store.read(dir, cleanPath);
        }
        catch (err) {
            if (!(err instanceof ArchNotFoundError))
                throw err;
        }
        let baseContent = null;
        try {
            baseContent = await this.store.read(archRoot, cleanPath);
        }
        catch (err) {
            if (err instanceof ArchNotFoundError) {
                baseContent = null;
            }
            else if (mode === 'selection') {
                throw new FormalReadFailure(err);
            }
            else {
                throw err;
            }
        }
        if (proposalContent !== null) {
            if (baseContent === null) {
                const diff = computeDiagramDiff(null, proposalContent, 'current');
                return {
                    mermaid: proposalContent,
                    proposalStatus: 'added',
                    ...(diff.fileStatus === 'unchanged' ? {} : { diff }),
                };
            }
            const diff = computeDiagramDiff(baseContent, proposalContent, 'current');
            const changed = diff.fileStatus !== 'unchanged';
            return {
                mermaid: proposalContent,
                proposalStatus: changed ? 'modified' : 'unchanged',
                ...(changed ? { diff } : {}),
            };
        }
        if (baseContent !== null) {
            const isDeleted = meta.deletedDiagrams.includes(cleanPath);
            return {
                mermaid: baseContent,
                proposalStatus: isDeleted ? 'deleted' : 'unchanged',
            };
        }
        throw new ArchNotFoundError(`Diagram not found in proposal ${id} or ${ARCH_DIR_NAME}/: ${cleanPath}`);
    }
    async computeSnapshot(archRoot, rawProposalId, baseFiles) {
        const { id, dir } = await resolveExistingProposalDir(archRoot, rawProposalId);
        const meta = await readMetadataFromDir(dir, id);
        const proposalFiles = await this.store.listFiles(dir);
        return await this.buildSnapshot(archRoot, id, dir, meta, proposalFiles, baseFiles);
    }
    async buildSnapshot(archRoot, id, dir, meta, proposalFiles, baseFiles) {
        const baseFileSet = new Set(baseFiles);
        const overlayFiles = new Set(proposalFiles);
        const deletedSet = new Set();
        for (const relPath of meta.deletedDiagrams) {
            if (baseFileSet.has(relPath) && !overlayFiles.has(relPath)) {
                deletedSet.add(relPath);
            }
        }
        const effectiveFiles = Array.from(new Set([...baseFiles, ...proposalFiles]))
            .sort((a, b) => a.localeCompare(b));
        const contents = new Map();
        const fileStatuses = new Map();
        const addedDiagrams = [];
        const modifiedDiagrams = [];
        const formalTargets = new Map();
        let addedNodes = 0;
        let removedNodes = 0;
        let openAnnotations = 0;
        await Promise.all(effectiveFiles.map(async (relPath) => {
            const fromProposal = overlayFiles.has(relPath);
            let content;
            if (fromProposal) {
                content = await this.store.read(dir, relPath);
            }
            else {
                try {
                    content = await this.store.read(archRoot, relPath);
                }
                catch (err) {
                    if (err instanceof ArchNotFoundError)
                        return;
                    throw new FormalReadFailure(err);
                }
            }
            contents.set(relPath, content);
            openAnnotations += this.reviewCount !== undefined
                ? this.reviewCount.countOpen(content)
                : countOpenAnnotations(content);
            if (!fromProposal) {
                if (deletedSet.has(relPath)) {
                    formalTargets.set(relPath, hashDiagramBody(content));
                    removedNodes += computeDiagramDiff(content, '', 'current').removedNodes.length;
                }
                return;
            }
            if (!baseFileSet.has(relPath)) {
                formalTargets.set(relPath, '<missing>');
                fileStatuses.set(relPath, 'added');
                addedDiagrams.push(relPath);
                addedNodes += countAddedNodes(computeDiagramDiff(null, content, 'current'));
                return;
            }
            let baseContent;
            try {
                baseContent = await this.store.read(archRoot, relPath);
            }
            catch (err) {
                if (err instanceof ArchNotFoundError) {
                    formalTargets.set(relPath, '<missing>');
                    fileStatuses.set(relPath, 'added');
                    addedDiagrams.push(relPath);
                    addedNodes += countAddedNodes(computeDiagramDiff(null, content, 'current'));
                    return;
                }
                throw new FormalReadFailure(err);
            }
            formalTargets.set(relPath, hashDiagramBody(baseContent));
            if (stripAnnotationLines(baseContent).trimEnd() !== stripAnnotationLines(content).trimEnd()) {
                fileStatuses.set(relPath, 'modified');
                modifiedDiagrams.push(relPath);
                const diff = computeDiagramDiff(baseContent, content, 'current');
                addedNodes += countAddedNodes(diff);
                removedNodes += diff.removedNodes.length;
            }
        }));
        for (const relPath of deletedSet) {
            fileStatuses.set(relPath, 'deleted');
        }
        addedDiagrams.sort((a, b) => a.localeCompare(b));
        modifiedDiagrams.sort((a, b) => a.localeCompare(b));
        const deletedDiagrams = Array.from(deletedSet).sort((a, b) => a.localeCompare(b));
        const fingerprint = createHash('sha256')
            .update(JSON.stringify(Array.from(formalTargets.entries()).sort(([a], [b]) => a.localeCompare(b))))
            .digest('hex');
        return {
            id,
            summary: {
                id,
                title: meta.title,
                status: meta.status,
                strategy: meta.strategy,
                scope: meta.scope,
                summary: meta.summary,
                complexity: meta.complexity,
                edgeDecisions: meta.edgeDecisions,
                deletedDiagrams,
                modifiedDiagrams,
                addedDiagrams,
                openAnnotations,
                addedNodes,
                removedNodes,
            },
            fingerprint,
            fileStatuses,
            files: effectiveFiles,
            contents,
        };
    }
}
//# sourceMappingURL=proposal-overlay.js.map
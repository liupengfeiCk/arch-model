/**
 * Domain model for project architecture modeling (`.arch/`).
 * Mirrors `.arch/arch-model/domain.mmd`.
 * @module dsh-harness-arch-model-bundle/types
 */
export const ARCH_DIR_NAME = '.arch';
export const EVOLVE_DIR_NAME = '.evolve';
export class ArchPathError extends Error {
    code = 'ARCH_PATH_INVALID';
    constructor(message) {
        super(message);
        this.name = 'ArchPathError';
    }
}
export class ArchNotFoundError extends Error {
    code = 'ARCH_NOT_FOUND';
    constructor(message) {
        super(message);
        this.name = 'ArchNotFoundError';
    }
}
export class ArchAmbiguityError extends Error {
    code = 'ARCH_AMBIGUOUS';
    candidates;
    constructor(message, candidates) {
        super(message);
        this.name = 'ArchAmbiguityError';
        this.candidates = candidates;
    }
}
export class ArchNoWorkspaceError extends Error {
    code = 'ARCH_NO_WORKSPACE';
    constructor(message = 'Unable to resolve workspace root for this session.') {
        super(message);
        this.name = 'ArchNoWorkspaceError';
    }
}
/**
 * Infer logical diagram kind from its `.arch/`-relative filename.
 * Directories carry structure; filename expresses the view slice.
 */
export function inferDiagramKind(relativePath) {
    const base = relativePath.split('/').pop()?.toLowerCase() ?? '';
    const stem = base.endsWith('.mmd') ? base.slice(0, -4) : base;
    if (stem === 'context' || stem === 'overview' || stem.startsWith('context-') || stem.startsWith('overview-')) {
        return 'OVERVIEW';
    }
    if (stem === 'domain' || stem.startsWith('domain-')) {
        return 'DOMAIN';
    }
    if (stem === 'class' || stem.startsWith('class-')) {
        return 'CLASS';
    }
    if (stem === 'dto'
        || stem.startsWith('dto-')
        || stem === 'schema'
        || stem.startsWith('schema-')
        || stem === 'er'
        || stem.startsWith('er-')
        || stem === 'data'
        || stem.startsWith('data-')) {
        return 'DATA';
    }
    if (stem === 'flow' || stem.startsWith('flow-')) {
        return 'FLOW';
    }
    if (stem === 'seq' || stem === 'sequence' || stem.startsWith('seq-') || stem.startsWith('sequence-')) {
        return 'SEQUENCE';
    }
    if (stem === 'state' || stem.startsWith('state-')) {
        return 'STATE';
    }
    return 'OTHER';
}
//# sourceMappingURL=types.js.map
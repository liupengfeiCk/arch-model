/**
 * Built-in `arch-modeling` skill provider (`ArchModelingGuide`).
 * Registers the packaged `SKILL.md` with DSH's skill registry using the same
 * bundled provider contract as `@deepseek-ai/dsh-skill-office`.
 * @module dsh-harness-arch-model-bundle/guide
 */
import type { Context } from '@deepseek-ai/cordis';
export interface ArchGuideConfig {
    /** Optional override directory containing `arch-modeling/SKILL.md`. */
    readonly skillRoot?: string;
}
export declare const name = "arch-model-guide";
export declare const inject: readonly ["skills"];
export declare function apply(ctx: Context, config?: ArchGuideConfig): void;
//# sourceMappingURL=guide.d.ts.map
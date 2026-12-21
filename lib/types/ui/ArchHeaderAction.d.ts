/**
 * One-click session header utility button that opens/reveals the `.arch/`
 * Architecture tab in the right sidebar.
 * @module dsh-harness-arch-model-bundle/ui/ArchHeaderAction
 */
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { ReactNode } from 'react';
export interface ArchHeaderActionInjected {
    readonly openArchTab: (sessionId: string) => void;
}
export type ArchHeaderActionProps = PropsRuntime<'conversation.session.header.utilities'> & PropsLocale<'archModel'> & InjectFace<ArchHeaderActionInjected>;
export declare function ArchHeaderAction(props: ArchHeaderActionProps): ReactNode;
//# sourceMappingURL=ArchHeaderAction.d.ts.map
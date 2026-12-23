/**
 * `ArchWebView`: right-sidebar tab body for `.arch/` directory-tree navigation,
 * live Mermaid diagram visualization with zoom/pan, clickable cross-diagram links,
 * Git-driven visual change highlighting (tree `A`/`M`, node `+`/`~`, line diff),
 * and full-lifecycle threaded collaboration annotations (`%% @review` + `%% @reply`).
 * Mirrors `ArchWebView` in `.arch/arch-model/flow.mmd`, `seq.mmd`, `class.mmd`.
 * @module dsh-harness-arch-model-bundle/ui/ArchWebView
 */
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client';
import { type ReactNode } from 'react';
import { type BoardClient } from './BoardClient.ts';
export interface ArchWebViewInjected {
    readonly wire: BoardClient;
    readonly sendToSession?: (sessionId: string, prompt: string, submit?: boolean) => Promise<boolean>;
    readonly sendDirectToSession?: (sessionId: string, prompt: string) => Promise<boolean>;
    readonly stopSession?: (sessionId: string) => Promise<boolean>;
}
export type ArchWebViewProps = PropsRuntime<'sidebar.right.pane.tab'> & PropsLocale<'archModel'> & InjectFace<ArchWebViewInjected>;
export declare function ArchWebView(props: ArchWebViewProps): ReactNode;
//# sourceMappingURL=ArchWebView.d.ts.map
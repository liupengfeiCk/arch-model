/**
 * Browser client entry for `dsh-harness-arch-model-bundle`:
 *   - Registers `arch-model` as a right-sidebar tab type (dockable, splittable,
 *     floating, fullscreen, and visible on the Guide page)
 *   - Mounts `ArchWebView` into `sidebar.right.pane.tab`
 *   - Adds a one-click "架构图" button in `conversation.session.header.utilities`
 * @module dsh-harness-arch-model-bundle/ui
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis';
export type { ArchModelLocaleKey } from './locales.ts';
export type { ArchTree, Diagram, DiagramKind, LiveFramePayload, TreeNode } from './types.ts';
export type { AnnotationMutation, ArchModelSubscription, ArchModelWireClient } from './wire-client.ts';
export type { BoardClient } from './BoardClient.ts';
export declare const ARCH_MODEL_KIND = "arch-model";
export declare const ARCH_MODEL_TAB_ID = "dsh-harness-arch-model-bundle";
export declare const name = "arch-model-ui";
export declare const inject: readonly ["slots", "locale", "sidebarRightTabs", "sidebarRight", "connection"];
export declare function apply(ctx: ClientContext): void;
//# sourceMappingURL=index.d.ts.map
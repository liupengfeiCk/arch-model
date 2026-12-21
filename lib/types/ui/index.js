/**
 * Browser client entry for `dsh-harness-arch-model-bundle`:
 *   - Registers `arch-model` as a right-sidebar tab type (dockable, splittable,
 *     floating, fullscreen, and visible on the Guide page)
 *   - Mounts `ArchWebView` into `sidebar.right.pane.tab`
 *   - Adds a one-click "架构图" button in `conversation.session.header.utilities`
 * @module dsh-harness-arch-model-bundle/ui
 */
import { ArchHeaderAction } from "./ArchHeaderAction.js";
import { GuideArtworkArch } from "./ArchIcon.js";
import { ArchWebView } from "./ArchWebView.js";
import { en, zh } from "./locales.js";
import { createArchModelWireClient } from "./wire-client.js";
export const ARCH_MODEL_KIND = 'arch-model';
export const ARCH_MODEL_TAB_ID = 'dsh-harness-arch-model-bundle';
const NS = 'archModel';
export const name = 'arch-model-ui';
export const inject = ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight', 'connection'];
export function apply(ctx) {
    const t = ctx.locale.bind(NS);
    const rpc = ctx.get('connection').rpc;
    const wire = createArchModelWireClient(rpc);
    ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'arch-model-ui: locales');
    ctx.effect(() => ctx.sidebarRightTabs.register({
        id: ARCH_MODEL_TAB_ID,
        kind: ARCH_MODEL_KIND,
        priority: 'builtin',
        title: () => t('tab.label'),
        guide: [{
                id: 'arch-model',
                order: 25,
                title: () => t('guide.title'),
                description: () => t('guide.description'),
                icon: GuideArtworkArch,
            }],
    }), 'arch-model-ui: tab definition');
    const webViewFace = { wire };
    ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab',
        key: ARCH_MODEL_TAB_ID,
        locale: NS,
        inject: () => webViewFace,
    }, ArchWebView)), 'arch-model-ui: tab body');
    const headerFace = {
        openArchTab: (sessionId) => {
            if (!ctx.sidebarRight.isExpanded()) {
                ctx.sidebarRight.toggleExpanded();
            }
            ctx.sidebarRight.openTabIn(sessionId, ARCH_MODEL_KIND);
        },
    };
    ctx.effect(() => ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
        name: 'conversation.session.header.utilities',
        id: 'arch-model',
        order: 15,
        locale: NS,
        inject: () => headerFace,
    }, ArchHeaderAction)), 'arch-model-ui: header action');
}
//# sourceMappingURL=index.js.map
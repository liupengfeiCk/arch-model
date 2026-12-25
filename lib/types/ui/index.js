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
import { BoardClient } from "./BoardClient.js";
import { en, zh } from "./locales.js";
import { probeConversationController, revealMainChat, } from "./chat-host.js";
export const ARCH_MODEL_KIND = 'arch-model';
export const ARCH_MODEL_TAB_ID = 'dsh-harness-arch-model-bundle';
const NS = 'archModel';
export const name = 'arch-model-ui';
export const inject = ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight', 'connection'];
export function apply(ctx) {
    const t = ctx.locale.bind(NS);
    const rpc = ctx.get('connection').rpc;
    const wire = new BoardClient(rpc);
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
    const sendToSession = async (sessionId, prompt, submit = true) => {
        const sessions = ctx.get('sessions');
        const conversation = ctx.get('conversation');
        if (sessions !== undefined && conversation !== undefined) {
            const actx = sessions.scope(sessionId);
            if (actx !== undefined) {
                try {
                    const input = conversation.input.for(actx);
                    input.setDraft(prompt);
                    if (submit) {
                        input.submit('queue', 'click');
                    }
                    else {
                        input.focus();
                    }
                    return true;
                }
                catch {
                    try {
                        if (submit) {
                            await actx.conversation.send(prompt);
                            return true;
                        }
                    }
                    catch {
                        // Fall through to clipboard fallback in ArchWebView.
                    }
                }
            }
        }
        return false;
    };
    /**
     * Direct send path for the companion chat dock: bypasses `conversation.input`
     * so the host's main Lexical composer is never disturbed.
     */
    const sendDirectToSession = async (sessionId, prompt) => {
        const sessions = ctx.get('sessions');
        if (sessions !== undefined) {
            const actx = sessions.scope(sessionId);
            if (actx !== undefined) {
                try {
                    await actx.conversation.send(prompt);
                    return true;
                }
                catch {
                    // Fall back to sendToSession below.
                }
            }
        }
        return await sendToSession(sessionId, prompt, true);
    };
    const stopSession = async (sessionId) => {
        const sessions = ctx.get('sessions');
        if (sessions !== undefined) {
            const binding = sessions.binding(sessionId);
            if (binding !== undefined) {
                try {
                    const res = await binding.session.cancel();
                    return res.ok;
                }
                catch {
                    return false;
                }
            }
        }
        return false;
    };
    const waitForComposerSeat = async () => {
        if (typeof document === 'undefined')
            return null;
        const nextFrame = () => new Promise((resolve) => {
            if (typeof requestAnimationFrame === 'function')
                requestAnimationFrame(() => { resolve(); });
            else
                setTimeout(resolve, 0);
        });
        await nextFrame();
        await nextFrame();
        for (let attempt = 0; attempt < 20; attempt += 1) {
            const seat = document.querySelector('[data-composer-seat]');
            if (seat !== null)
                return seat;
            await nextFrame();
        }
        return null;
    };
    const getBinding = (sessionId) => {
        const sessions = ctx.get('sessions');
        return sessions?.binding?.(sessionId);
    };
    const readPendingInteraction = (sessionId, key) => {
        const uiSession = ctx.get('uiSession');
        const pending = uiSession?.pendingInteractions?.getSnapshot().get(sessionId);
        return pending !== undefined && pending.key === key ? pending : undefined;
    };
    const chatHost = {
        getBinding,
        probeConversation: () => probeConversationController(ctx.get('conversation')),
        get pendingInteractions() {
            const uiSession = ctx.get('uiSession');
            return uiSession?.pendingInteractions;
        },
        submitQuestionAnswer: async (sessionId, key, answers) => {
            const pending = readPendingInteraction(sessionId, key);
            if (pending === undefined || !Array.isArray(pending.questions) || typeof pending.answer !== 'function') {
                throw new Error('pending question unavailable');
            }
            await pending.answer({
                answers: answers.map(answer => ({
                    id: answer.id,
                    selected: [...answer.selected],
                    ...(answer.custom === undefined ? {} : { custom: answer.custom }),
                })),
            });
        },
        submitApprovalDecision: async (sessionId, key, decision) => {
            const pending = readPendingInteraction(sessionId, key);
            if (pending === undefined || pending.kind !== 'approval' || typeof pending.answer !== 'function') {
                throw new Error('pending approval unavailable');
            }
            await pending.answer(decision);
        },
        revealMainChat: async (sessionId) => {
            const binding = getBinding(sessionId);
            if (binding === undefined)
                return { ok: false, error: 'binding unavailable' };
            const uiWorkspace = ctx.get('uiWorkspace');
            const conversation = ctx.get('conversation');
            return revealMainChat({
                sessionId,
                getBinding: id => getBinding(id),
                openSession: typeof uiWorkspace?.openSession === 'function'
                    ? (id) => { uiWorkspace.openSession?.(id); }
                    : undefined,
                tabsIn: id => ctx.sidebarRight.tabsIn(id),
                hide: tabId => { ctx.sidebarRight.hide(tabId); },
                isExpanded: () => ctx.sidebarRight.isExpanded(),
                toggleExpanded: () => { ctx.sidebarRight.toggleExpanded(); },
                isFullscreen: () => ctx.sidebarRight.isFullscreen(),
                exitFullscreen: () => { ctx.sidebarRight.exitFullscreen(); },
                archModelKind: ARCH_MODEL_KIND,
                findComposerSeat: () => typeof document === 'undefined' ? null : document.querySelector('[data-composer-seat]'),
                waitForLayout: waitForComposerSeat,
                focusInput: (sessionCtx) => { conversation?.input?.for(sessionCtx).focus(); },
                activeElement: () => typeof document === 'undefined' ? null : document.activeElement,
            });
        },
        feedbackAvailable: () => {
            const feedbackUi = ctx.get('feedbackUi');
            return typeof feedbackUi?.openSession === 'function';
        },
        openFeedback: async (sessionId) => {
            const feedbackUi = ctx.get('feedbackUi');
            if (typeof feedbackUi?.openSession !== 'function')
                return false;
            try {
                const result = await Promise.resolve(feedbackUi.openSession(sessionId));
                return result !== false;
            }
            catch {
                return false;
            }
        },
    };
    const webViewFace = {
        wire,
        sendToSession,
        sendDirectToSession,
        stopSession,
        chatHost,
    };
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
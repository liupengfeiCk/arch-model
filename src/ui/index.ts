/**
 * Browser client entry for `dsh-harness-arch-model-bundle`:
 *   - Registers `arch-model` as a right-sidebar tab type (dockable, splittable,
 *     floating, fullscreen, and visible on the Guide page)
 *   - Mounts `ArchWebView` into `sidebar.right.pane.tab`
 *   - Adds a one-click "架构图" button in `conversation.session.header.utilities`
 * @module dsh-harness-arch-model-bundle/ui
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import { ArchHeaderAction, type ArchHeaderActionInjected } from './ArchHeaderAction.tsx'
import { GuideArtworkArch } from './ArchIcon.tsx'
import { ArchWebView, type ArchChatHost, type ArchWebViewInjected } from './ArchWebView.tsx'
import { BoardClient } from './BoardClient.ts'
import { en, zh } from './locales.ts'
import {
  probeConversationController,
  revealMainChat,
  type PendingApprovalDecisionView,
  type PendingInteractionView,
  type PendingQuestionAnswerItemView,
} from './chat-host.ts'

export type { ArchModelLocaleKey } from './locales.ts'
export type { ArchTree, Diagram, DiagramKind, LiveFramePayload, TreeNode } from './types.ts'
export type { AnnotationMutation, ArchModelSubscription, ArchModelWireClient } from './wire-client.ts'
export type { BoardClient } from './BoardClient.ts'

export const ARCH_MODEL_KIND = 'arch-model'
export const ARCH_MODEL_TAB_ID = 'dsh-harness-arch-model-bundle'
const NS = 'archModel'

export const name = 'arch-model-ui'
export const inject = ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight', 'connection'] as const

export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind(NS)
  const rpc = (ctx.get('connection') as ConnectionHandle).rpc
  const wire = new BoardClient(rpc)

  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'arch-model-ui: locales')

  ctx.effect(
    () => ctx.sidebarRightTabs.register({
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
    }),
    'arch-model-ui: tab definition',
  )

  const sendToSession = async (sessionId: string, prompt: string, submit = true): Promise<boolean> => {
    const sessions = ctx.get('sessions')
    const conversation = ctx.get('conversation')
    if (sessions !== undefined && conversation !== undefined) {
      const actx = sessions.scope(sessionId as SessionId)
      if (actx !== undefined) {
        try {
          const input = conversation.input.for(actx)
          input.setDraft(prompt)
          if (submit) {
            input.submit('queue', 'click')
          } else {
            input.focus()
          }
          return true
        } catch {
          try {
            if (submit) {
              await actx.conversation.send(prompt)
              return true
            }
          } catch {
            // Fall through to clipboard fallback in ArchWebView.
          }
        }
      }
    }
    return false
  }

  /**
   * Direct send path for the companion chat dock: bypasses `conversation.input`
   * so the host's main Lexical composer is never disturbed.
   */
  const sendDirectToSession = async (sessionId: string, prompt: string): Promise<boolean> => {
    const sessions = ctx.get('sessions')
    if (sessions !== undefined) {
      const actx = sessions.scope(sessionId as SessionId)
      if (actx !== undefined) {
        try {
          await actx.conversation.send(prompt)
          return true
        } catch {
          // Fall back to sendToSession below.
        }
      }
    }
    return await sendToSession(sessionId, prompt, true)
  }

  const stopSession = async (sessionId: string): Promise<boolean> => {
    const sessions = ctx.get('sessions')
    if (sessions !== undefined) {
      const binding = sessions.binding(sessionId as SessionId)
      if (binding !== undefined) {
        try {
          const res = await binding.session.cancel()
          return res.ok
        } catch {
          return false
        }
      }
    }
    return false
  }

  const waitForComposerSeat = async (): Promise<Element | null> => {
    if (typeof document === 'undefined') return null
    const nextFrame = (): Promise<void> => new Promise((resolve) => {
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => { resolve() })
      else setTimeout(resolve, 0)
    })
    await nextFrame()
    await nextFrame()
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const seat = document.querySelector('[data-composer-seat]')
      if (seat !== null) return seat
      await nextFrame()
    }
    return null
  }

  const getBinding = (sessionId: string): SessionBinding | undefined => {
    const sessions = ctx.get('sessions') as {
      readonly binding?: (id: SessionId) => SessionBinding | undefined
    } | undefined
    return sessions?.binding?.(sessionId as SessionId)
  }

  const readPendingInteraction = (sessionId: string, key: string): unknown => {
    const uiSession = ctx.get('uiSession') as {
      readonly pendingInteractions?: {
        readonly getSnapshot: () => ReadonlyMap<string, PendingInteractionView>
      }
    } | undefined
    const pending = uiSession?.pendingInteractions?.getSnapshot().get(sessionId)
    return pending !== undefined && pending.key === key ? pending : undefined
  }

  const chatHost: ArchChatHost = {
    getBinding,
    probeConversation: () => probeConversationController(ctx.get('conversation')),
    get pendingInteractions() {
      const uiSession = ctx.get('uiSession') as {
        readonly pendingInteractions?: {
          readonly getSnapshot: () => ReadonlyMap<string, PendingInteractionView>
          readonly subscribe: (listener: () => void) => () => void
        }
      } | undefined
      return uiSession?.pendingInteractions
    },
    submitQuestionAnswer: async (
      sessionId: string,
      key: string,
      answers: readonly PendingQuestionAnswerItemView[],
    ) => {
      const pending = readPendingInteraction(sessionId, key) as {
        readonly questions?: unknown
        readonly answer?: (answer: unknown) => Promise<void>
      } | undefined
      if (pending === undefined || !Array.isArray(pending.questions) || typeof pending.answer !== 'function') {
        throw new Error('pending question unavailable')
      }
      await pending.answer({
        answers: answers.map(answer => ({
          id: answer.id,
          selected: [...answer.selected],
          ...(answer.custom === undefined ? {} : { custom: answer.custom }),
        })),
      })
    },
    submitApprovalDecision: async (
      sessionId: string,
      key: string,
      decision: PendingApprovalDecisionView,
    ) => {
      const pending = readPendingInteraction(sessionId, key) as {
        readonly kind?: string
        readonly answer?: (outcome: unknown) => Promise<void>
      } | undefined
      if (pending === undefined || pending.kind !== 'approval' || typeof pending.answer !== 'function') {
        throw new Error('pending approval unavailable')
      }
      await pending.answer(decision)
    },
    revealMainChat: async (sessionId: string) => {
      const binding = getBinding(sessionId)
      if (binding === undefined) return { ok: false, error: 'binding unavailable' }
      const uiWorkspace = ctx.get('uiWorkspace' as never) as {
        readonly openSession?: (target: SessionId) => void
      } | undefined
      const conversation = ctx.get('conversation') as {
        readonly input?: { for(sessionCtx: unknown): { focus(): void } }
      } | undefined
      return revealMainChat({
        sessionId,
        getBinding: id => getBinding(id),
        openSession: typeof uiWorkspace?.openSession === 'function'
          ? (id) => { uiWorkspace.openSession?.(id as SessionId) }
          : undefined,
        tabsIn: id => ctx.sidebarRight.tabsIn(id as SessionId),
        hide: tabId => { ctx.sidebarRight.hide(tabId as never) },
        isExpanded: () => ctx.sidebarRight.isExpanded(),
        toggleExpanded: () => { ctx.sidebarRight.toggleExpanded() },
        isFullscreen: () => ctx.sidebarRight.isFullscreen(),
        exitFullscreen: () => { ctx.sidebarRight.exitFullscreen() },
        archModelKind: ARCH_MODEL_KIND,
        findComposerSeat: () => typeof document === 'undefined' ? null : document.querySelector('[data-composer-seat]'),
        waitForLayout: waitForComposerSeat,
        focusInput: (sessionCtx) => { conversation?.input?.for(sessionCtx).focus() },
        activeElement: () => typeof document === 'undefined' ? null : document.activeElement,
      })
    },
    feedbackAvailable: () => {
      const feedbackUi = ctx.get('feedbackUi' as never) as { readonly openSession?: unknown } | undefined
      return typeof feedbackUi?.openSession === 'function'
    },
    openFeedback: async (sessionId: string) => {
      const feedbackUi = ctx.get('feedbackUi' as never) as {
        readonly openSession?: (id: SessionId) => unknown
      } | undefined
      if (typeof feedbackUi?.openSession !== 'function') return false
      try {
        const result = await Promise.resolve(feedbackUi.openSession(sessionId as SessionId))
        return result !== false
      } catch {
        return false
      }
    },
  }

  const webViewFace: ArchWebViewInjected = {
    wire,
    sendToSession,
    sendDirectToSession,
    stopSession,
    chatHost,
  }
  ctx.effect(
    () => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
      {
        name: 'sidebar.right.pane.tab',
        key: ARCH_MODEL_TAB_ID,
        locale: NS,
        inject: () => webViewFace,
      },
      ArchWebView,
    )),
    'arch-model-ui: tab body',
  )

  const headerFace: ArchHeaderActionInjected = {
    openArchTab: (sessionId: string) => {
      if (!ctx.sidebarRight.isExpanded()) {
        ctx.sidebarRight.toggleExpanded()
      }
      ctx.sidebarRight.openTabIn(sessionId as SessionId, ARCH_MODEL_KIND)
    },
  }
  ctx.effect(
    () => ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register(
      {
        name: 'conversation.session.header.utilities',
        id: 'arch-model',
        order: 15,
        locale: NS,
        inject: () => headerFace,
      },
      ArchHeaderAction,
    )),
    'arch-model-ui: header action',
  )
}

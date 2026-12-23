/**
 * `AgentChatDock`: resizable companion main-agent conversation pane docked
 * right beside the Mermaid architecture canvas.
 *
 * Design invariant: reads the active Session's live transcript directly via
 * `useConversation(s => s.views.get('chat')?.legacy)` and submits through
 * `actx.conversation.send` without mounting a second Lexical `DraftEditor`
 * (avoiding focus/root-element collisions with the host's main composer).
 * Automatically carries current diagram / selected-node focus context and
 * integrates hybrid voice dictation.
 * @module dsh-harness-arch-model-bundle/ui/AgentChatDock
 */

import type {
  AssistantBlock,
  ConversationNode,
  PartialAssistant,
  RunningToolCall,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react'
import type { BoardClient } from './BoardClient.ts'
import type { ArchModelLocaleKey } from './locales.ts'
import {
  CheckSmallIcon,
  CloseSmallIcon,
  FileTargetIcon,
  MicIcon,
  SendArrowIcon,
  SlidersIcon,
  StopSquareIcon,
  TerminalSmallIcon,
} from './ArchIcon.tsx'
import {
  useVoiceInput,
  type EffectiveVoiceEngine,
} from './voice-recorder.ts'
import type { VoiceProviderMode } from './types.ts'
import css from './ArchWebView.module.css'

export const CHAT_DOCK_WIDTH_STORAGE_KEY = 'archModel.chatDockWidth.v1'
export const DEFAULT_CHAT_DOCK_WIDTH = 360
export const MIN_CHAT_DOCK_WIDTH = 260
export const MAX_CHAT_DOCK_WIDTH = 640

export interface DiagramChatFocus {
  readonly diagramPath: string | null
  readonly selectedTargets: readonly string[]
  readonly activeProposalId: string | null
  readonly diagramMermaid?: string | null | undefined
}

const MERMAID_KEYWORDS = new Set([
  'flowchart', 'graph', 'subgraph', 'end', 'direction', 'classDef', 'class',
  'style', 'linkStyle', 'click', 'stateDiagram', 'sequenceDiagram', 'classDiagram',
  'erDiagram', 'participant', 'actor', 'note', 'loop', 'alt', 'else', 'opt', 'par',
  'activate', 'deactivate', 'state', 'as', 'TD', 'TB', 'LR', 'RL', 'BT', 'true', 'false',
])

/**
 * Extract concise technical vocabulary (selected node IDs, diagram filename,
 * Mermaid node IDs & PascalCase/camelCase identifiers) as ASR hotwords so
 * local/cloud speech models accurately transcribe code & architecture terms.
 */
export function buildDiagramVoicePrompt(focus: DiagramChatFocus): string {
  const seen = new Set<string>()
  const terms: string[] = []
  let totalChars = 0

  const add = (raw: string): void => {
    const token = raw.trim().replace(/^["'`]+|["'`]+$/g, '')
    if (token.length < 2 || token.length > 48) return
    if (MERMAID_KEYWORDS.has(token)) return
    const key = token.toLowerCase()
    if (seen.has(key)) return
    if (terms.length >= 36 || totalChars + token.length + 2 > 520) return
    seen.add(key)
    terms.push(token)
    totalChars += token.length + 2
  }

  for (const target of focus.selectedTargets) add(target)
  if (focus.diagramPath !== null) {
    const parts = focus.diagramPath.split('/')
    const file = parts[parts.length - 1]
    if (file) add(file)
    for (const seg of parts.slice(0, -1)) add(seg)
  }
  if (focus.activeProposalId !== null) add(focus.activeProposalId)

  const src = focus.diagramMermaid
  if (src) {
    for (const line of src.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('%%')) continue
      // Node declarations like `AgentChatDock["..."]`, `subgraph ViewStream`, `participant BoardClient`
      const nodeDecl = /^(?:subgraph\s+|participant\s+|actor\s+|class\s+)?([A-Za-z_][A-Za-z0-9_.-]{2,})(?:\s*[\[(<{]|\s+as\s+|\s*$)/.exec(trimmed)
      if (nodeDecl?.[1]) add(nodeDecl[1])
      // Technical English identifiers (CamelCase / snake_case / file.ext) inside labels
      const techMatches = trimmed.matchAll(/\b([A-Z][a-z0-9]+[A-Z][A-Za-z0-9]*|[A-Za-z][A-Za-z0-9_-]*\.(?:ts|tsx|js|mmd|json|py|md|sh)|[A-Z]{2,6})\b/g)
      for (const m of techMatches) {
        if (m[1]) add(m[1])
      }
      if (terms.length >= 36) break
    }
  }

  return terms.join(', ')
}

/** Structural slice matching DSH `ChatSnapshot.legacy`. */
export interface CompanionChatLegacySlice {
  readonly nodes: readonly ConversationNode[]
  readonly partial: PartialAssistant | null
  readonly runningCalls: readonly RunningToolCall[]
}

export interface AgentChatDockProps {
  readonly sessionId: string
  readonly running: boolean
  readonly legacy: CompanionChatLegacySlice | undefined
  readonly focus: DiagramChatFocus
  readonly wire: BoardClient
  readonly onSendMessage: (prompt: string) => Promise<boolean>
  readonly onStopSession?: (() => Promise<boolean>) | undefined
  readonly onClose: () => void
  readonly t: (key: ArchModelLocaleKey) => string
}

const CONTEXT_TAG_PREFIX = '[架构视图上下文:'

/** Compose outgoing message with an optional crisp single-line diagram focus header. */
export function composeDiagramChatPrompt(
  text: string,
  focus: DiagramChatFocus,
  attachContext: boolean,
): string {
  const trimmed = text.trim()
  if (!trimmed) return ''
  if (!attachContext || focus.diagramPath === null) return trimmed
  const parts: string[] = [`.arch/${focus.diagramPath}`]
  if (focus.activeProposalId !== null) {
    parts.push(`演进方案: ${focus.activeProposalId}`)
  }
  if (focus.selectedTargets.length > 0) {
    parts.push(`选中节点: ${focus.selectedTargets.join(', ')}`)
  }
  return `${CONTEXT_TAG_PREFIX} ${parts.join(' | ')}]\n${trimmed}`
}

/** Split our own auto-prepended diagram context tag from a user message for clean bubble display. */
export function splitDiagramContextHeader(raw: string): {
  readonly contextTag: string | null
  readonly body: string
} {
  if (!raw.startsWith(CONTEXT_TAG_PREFIX)) {
    return { contextTag: null, body: raw }
  }
  const nl = raw.indexOf('\n')
  if (nl < 0) return { contextTag: null, body: raw }
  const firstLine = raw.slice(0, nl).trim()
  if (!firstLine.endsWith(']')) return { contextTag: null, body: raw }
  return {
    contextTag: firstLine.slice(CONTEXT_TAG_PREFIX.length, -1).trim(),
    body: raw.slice(nl + 1),
  }
}

function extractTextFromContentBlocks(blocks: readonly unknown[] | undefined): string {
  if (!Array.isArray(blocks)) return ''
  const parts: string[] = []
  for (const block of blocks) {
    if (block !== null && typeof block === 'object' && 'type' in block) {
      const typed = block as { type?: unknown; text?: unknown }
      if (typed.type === 'text' && typeof typed.text === 'string') {
        parts.push(typed.text)
      }
    }
  }
  return parts.join('\n').trim()
}

function formatElapsed(seconds: number): string {
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

function loadDockWidth(): number {
  if (typeof window === 'undefined' || !window.localStorage) return DEFAULT_CHAT_DOCK_WIDTH
  try {
    const raw = Number(window.localStorage.getItem(CHAT_DOCK_WIDTH_STORAGE_KEY))
    if (Number.isFinite(raw) && raw >= MIN_CHAT_DOCK_WIDTH && raw <= MAX_CHAT_DOCK_WIDTH) {
      return raw
    }
  } catch {
    // ignore
  }
  return DEFAULT_CHAT_DOCK_WIDTH
}

function engineLabelKey(engine: EffectiveVoiceEngine): ArchModelLocaleKey {
  switch (engine) {
    case 'host': return 'chat.voice.engineHost'
    case 'custom': return 'chat.voice.engineCustom'
    case 'browser': return 'chat.voice.engineBrowser'
    case 'unconfigured': return 'chat.voice.engineUnconfigured'
  }
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const nodes: ReactNode[] = []
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^)]+\))/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  let key = 0
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index))
    }
    const token = match[0]
    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(<code key={key++} className={css.chatInlineCode}>{token.slice(1, -1)}</code>)
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(<strong key={key++}>{renderInlineMarkdown(token.slice(2, -2))}</strong>)
    } else if (token.startsWith('[')) {
      const sep = token.indexOf('](')
      const label = token.slice(1, sep)
      const href = token.slice(sep + 2, -1)
      nodes.push(
        <a key={key++} href={href} target="_blank" rel="noopener noreferrer" className={css.chatLink}>
          {label}
        </a>,
      )
    }
    lastIndex = match.index + token.length
  }
  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex))
  }
  return nodes
}

function CompactMarkdown({ text }: { readonly text: string }): ReactNode {
  const segments = text.split(/(```[\s\S]*?```)/g)
  return (
    <>
      {segments.map((segment, idx) => {
        if (segment.startsWith('```') && segment.endsWith('```')) {
          const inner = segment.slice(3, -3)
          const firstNl = inner.indexOf('\n')
          const code = firstNl >= 0 ? inner.slice(firstNl + 1) : inner
          return (
            <pre key={idx} className={css.chatCodeBlock}>
              <code>{code.replace(/\n$/, '')}</code>
            </pre>
          )
        }
        const lines = segment.split('\n')
        return (
          <div key={idx} className={css.chatTextSegment}>
            {lines.map((line, lineIdx) => {
              const heading = /^(#{1,4})\s+(.+)$/.exec(line)
              if (heading !== null) {
                return (
                  <div key={lineIdx} className={css.chatHeading}>
                    {renderInlineMarkdown(heading[2] ?? '')}
                  </div>
                )
              }
              const list = /^(\s*[-*+]|\s*\d+\.)\s+(.+)$/.exec(line)
              if (list !== null) {
                return (
                  <div key={lineIdx} className={css.chatListItem}>
                    <span className={css.chatListBullet}>{list[1]?.trim()}</span>
                    <span>{renderInlineMarkdown(list[2] ?? '')}</span>
                  </div>
                )
              }
              if (line.trim().length === 0) {
                return <div key={lineIdx} className={css.chatBlankLine} />
              }
              return <div key={lineIdx}>{renderInlineMarkdown(line)}</div>
            })}
          </div>
        )
      })}
    </>
  )
}

function AssistantBlocksView({
  blocks,
  t,
}: {
  readonly blocks: readonly AssistantBlock[]
  readonly t: (key: ArchModelLocaleKey) => string
}): ReactNode {
  const items: ReactNode[] = []
  blocks.forEach((block, idx) => {
    if (block.kind === 'reasoning' && block.text.trim().length > 0) {
      items.push(
        <details key={`r-${idx}`} className={css.chatReasoning}>
          <summary className={css.chatReasoningSummary}>
            {t('chat.reasoning')}
          </summary>
          <div className={css.chatReasoningBody}>{block.text}</div>
        </details>,
      )
    } else if (block.kind === 'text' && block.text.trim().length > 0) {
      items.push(
        <div key={`t-${idx}`} className={css.chatMarkdown}>
          <CompactMarkdown text={block.text} />
        </div>,
      )
    } else if (block.kind === 'tool-call') {
      items.push(
        <span key={`tc-${block.callId || idx}`} className={css.chatToolPill}>
          <TerminalSmallIcon size={11} />
          <span>{block.name}</span>
        </span>,
      )
    }
  })
  if (items.length === 0) return null
  return <>{items}</>
}

export function AgentChatDock(props: AgentChatDockProps): ReactNode {
  const {
    running,
    legacy,
    focus,
    wire,
    onSendMessage,
    onStopSession,
    onClose,
    t,
  } = props

  const [width, setWidth] = useState<number>(() => loadDockWidth())
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [attachContext, setAttachContext] = useState(true)
  const [voiceSettingsOpen, setVoiceSettingsOpen] = useState(false)
  const [pinnedToBottom, setPinnedToBottom] = useState(true)

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const resizingRef = useRef<{ startX: number; startWidth: number } | null>(null)

  const sendText = useCallback(async (rawText: string) => {
    const prompt = composeDiagramChatPrompt(rawText, focus, attachContext)
    if (!prompt || sending) return
    setSending(true)
    setSendError(null)
    try {
      const ok = await onSendMessage(prompt)
      if (ok) {
        setDraft('')
        setPinnedToBottom(true)
      } else {
        setSendError(t('chat.sendFailed'))
      }
    } catch (err) {
      setSendError(err instanceof Error ? err.message : t('chat.sendFailed'))
    } finally {
      setSending(false)
    }
  }, [attachContext, focus, onSendMessage, sending, t])

  const voicePrompt = useMemo(() => buildDiagramVoicePrompt(focus), [focus])

  const voice = useVoiceInput({
    wire,
    prompt: voicePrompt,
    onTranscript: (text, autoSend) => {
      if (autoSend) {
        const combined = draft.trim() ? `${draft.trim()} ${text}` : text
        void sendText(combined)
      } else {
        setDraft(prev => (prev.trim() ? `${prev.trim()} ${text}` : text))
        requestAnimationFrame(() => { textareaRef.current?.focus() })
      }
    },
  })

  const engineBadgeText = useMemo(() => {
    if (voice.effectiveEngine === 'custom') {
      const modelName = voice.config.customModel.trim() || voice.status?.defaultCustomModel?.trim()
      if (modelName && modelName !== 'whisper-1') return modelName
    }
    return t(engineLabelKey(voice.effectiveEngine))
  }, [t, voice.config.customModel, voice.effectiveEngine, voice.status?.defaultCustomModel])

  // Auto-scroll when pinned to bottom
  const nodes = legacy?.nodes ?? []
  const partial = legacy?.partial ?? null
  const runningCalls = legacy?.runningCalls ?? []

  const streamSignature = useMemo(() => {
    const lastNode = nodes.length > 0 ? nodes[nodes.length - 1] : undefined
    const partialLen = partial?.blocks.reduce((sum: number, b: AssistantBlock) => (
      sum + (b.kind === 'text' || b.kind === 'reasoning' ? b.text.length : 1)
    ), 0) ?? 0
    return `${nodes.length}:${lastNode?.seq ?? 0}:${partialLen}:${runningCalls.length}:${running ? 1 : 0}`
  }, [nodes, partial, runningCalls.length, running])

  useEffect(() => {
    if (!pinnedToBottom) return
    const el = scrollRef.current
    if (el !== null) {
      el.scrollTop = el.scrollHeight
    }
  }, [pinnedToBottom, streamSignature])

  const handleScroll = useCallback(() => {
    const el = scrollRef.current
    if (el === null) return
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    setPinnedToBottom(distanceFromBottom <= 36)
  }, [])

  // Resize handle drag
  const handleResizeStart = useCallback((ev: ReactMouseEvent<HTMLDivElement>) => {
    ev.preventDefault()
    resizingRef.current = { startX: ev.clientX, startWidth: width }
    const onMove = (moveEvent: MouseEvent): void => {
      const state = resizingRef.current
      if (state === null) return
      const delta = state.startX - moveEvent.clientX
      const next = Math.max(MIN_CHAT_DOCK_WIDTH, Math.min(MAX_CHAT_DOCK_WIDTH, Math.round(state.startWidth + delta)))
      setWidth(next)
    }
    const onUp = (): void => {
      resizingRef.current = null
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      setWidth((finalW) => {
        try { window.localStorage.setItem(CHAT_DOCK_WIDTH_STORAGE_KEY, String(finalW)) } catch { /* ignore */ }
        return finalW
      })
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }, [width])

  const handleKeyDown = useCallback((ev: KeyboardEvent<HTMLTextAreaElement>) => {
    if (ev.nativeEvent.isComposing || ev.keyCode === 229) return
    if (ev.key === 'Enter' && !ev.shiftKey) {
      ev.preventDefault()
      void sendText(draft)
    } else if (ev.key === 'Escape' && voice.phase === 'recording') {
      ev.preventDefault()
      voice.cancel()
    }
  }, [draft, sendText, voice])

  const visibleMessages = useMemo(() => {
    const out: ReactNode[] = []
    for (const node of nodes) {
      if (node.kind === 'user' || node.kind === 'steering') {
        const text = extractTextFromContentBlocks(node.content as readonly unknown[])
        if (!text) continue
        const { contextTag, body } = splitDiagramContextHeader(text)
        out.push(
          <div key={`u-${node.seq}`} className={css.chatMsgUser}>
            {contextTag !== null && (
              <div className={css.chatMsgContextTag}>
                <FileTargetIcon size={11} />
                <span>{contextTag}</span>
              </div>
            )}
            <div className={css.chatMsgUserBody}>{body}</div>
          </div>,
        )
      } else if (node.kind === 'assistant') {
        const content = <AssistantBlocksView blocks={node.blocks} t={t} />
        const hasVisible = node.blocks.some((b: AssistantBlock) =>
          (b.kind === 'text' && b.text.trim().length > 0)
          || (b.kind === 'reasoning' && b.text.trim().length > 0)
          || b.kind === 'tool-call')
        if (!hasVisible) continue
        out.push(
          <div key={`a-${node.seq}`} className={css.chatMsgAssistant}>
            {content}
            {node.interrupted && (
              <span className={css.chatInterruptedTag}>{t('chat.interrupted')}</span>
            )}
          </div>,
        )
      } else if (node.kind === 'tool-result') {
        out.push(
          <div
            key={`tr-${node.seq}`}
            className={`${css.chatToolRow} ${node.isError ? css.chatToolRowError : ''}`}
            title={node.name}
          >
            <span className={css.chatToolRowIcon}>
              {node.isError ? <CloseSmallIcon size={11} /> : <CheckSmallIcon size={11} />}
            </span>
            <span className={css.chatToolName}>{node.name || 'tool'}</span>
          </div>,
        )
      } else if (node.kind === 'turn-error') {
        out.push(
          <div key={`err-${node.seq}`} className={css.chatTurnError}>
            {node.message || node.code || t('chat.turnError')}
          </div>,
        )
      }
    }
    return out
  }, [nodes, t])

  return (
    <aside
      className={css.chatDock}
      style={{ width }}
      data-arch-chat-dock
      aria-label={t('chat.title')}
    >
      <div
        className={css.chatResizeHandle}
        onMouseDown={handleResizeStart}
        title={t('chat.resizeTooltip')}
        role="separator"
        aria-orientation="vertical"
      />

      <div className={css.chatHeader}>
        <div className={css.chatHeaderLeft}>
          <span className={`${css.chatStatusDot} ${running ? css.chatStatusDotRunning : ''}`} />
          <span className={css.chatTitle}>{t('chat.title')}</span>
          <span className={css.chatStatusLabel}>
            {running ? t('chat.statusRunning') : t('chat.statusIdle')}
          </span>
        </div>
        <button
          type="button"
          className={css.chatCloseBtn}
          onClick={onClose}
          title={t('chat.close')}
          aria-label={t('chat.close')}
        >
          <CloseSmallIcon size={13} />
        </button>
      </div>

      <div
        ref={scrollRef}
        className={css.chatMessages}
        onScroll={handleScroll}
        data-arch-chat-messages
      >
        {visibleMessages.length === 0 && partial === null && runningCalls.length === 0 ? (
          <div className={css.chatEmpty}>
            <div className={css.chatEmptyTitle}>{t('chat.emptyTitle')}</div>
            <div className={css.chatEmptyHint}>{t('chat.emptyHint')}</div>
          </div>
        ) : (
          <>
            {visibleMessages}
            {partial !== null && (
              <div className={`${css.chatMsgAssistant} ${css.chatMsgStreaming}`}>
                <AssistantBlocksView blocks={partial.blocks} t={t} />
              </div>
            )}
            {runningCalls.map(call => (
              <div key={`rc-${call.callId}`} className={`${css.chatToolRow} ${css.chatToolRowRunning}`}>
                <span className={css.chatSpinner}>◌</span>
                <span className={css.chatToolName}>{call.name}</span>
              </div>
            ))}
          </>
        )}
      </div>

      {!pinnedToBottom && (
        <button
          type="button"
          className={css.chatJumpBottom}
          onClick={() => {
            setPinnedToBottom(true)
            if (scrollRef.current !== null) {
              scrollRef.current.scrollTop = scrollRef.current.scrollHeight
            }
          }}
        >
          ↓ {t('chat.jumpBottom')}
        </button>
      )}

      {voiceSettingsOpen && (
        <div className={css.voiceSettingsPopover} data-arch-voice-settings>
          <div className={css.voiceSettingsHeader}>
            <span>{t('chat.voice.settingsTitle')}</span>
            <button
              type="button"
              className={css.chatCloseBtn}
              onClick={() => { setVoiceSettingsOpen(false) }}
              aria-label={t('chat.close')}
            >
              <CloseSmallIcon size={13} />
            </button>
          </div>
          <label className={css.voiceField}>
            <span>{t('chat.voice.engineLabel')}</span>
            <select
              className={css.voiceSelect}
              value={voice.config.providerMode}
              onChange={(ev) => {
                voice.updateConfig({ providerMode: ev.target.value as VoiceProviderMode })
              }}
            >
              <option value="auto">{t('chat.voice.modeAuto')}</option>
              <option value="host" disabled={!voice.status?.hostSpeechAvailable}>
                {t('chat.voice.modeHost')}
                {!voice.status?.hostSpeechAvailable ? ` (${t('chat.voice.notInstalled')})` : ''}
              </option>
              <option value="custom">{t('chat.voice.modeCustom')}</option>
              <option value="browser" disabled={!voice.hasBrowserSpeech}>
                {t('chat.voice.modeBrowser')}
              </option>
            </select>
          </label>
          <label className={css.voiceField}>
            <span>{t('chat.voice.languageLabel')}</span>
            <select
              className={css.voiceSelect}
              value={voice.config.language}
              onChange={(ev) => { voice.updateConfig({ language: ev.target.value }) }}
            >
              <option value="zh">中文 (zh)</option>
              <option value="en">English (en)</option>
              <option value="auto">{t('chat.voice.langAuto')}</option>
            </select>
          </label>
          <label className={css.voiceField}>
            <span>{t('chat.voice.endpointLabel')}</span>
            <input
              type="text"
              className={css.voiceInput}
              value={voice.config.customEndpoint}
              onChange={(ev) => { voice.updateConfig({ customEndpoint: ev.target.value }) }}
              placeholder={
                voice.status?.customAsrConfigured
                  ? t('chat.voice.endpointConfiguredByHost')
                  : 'https://api.openai.com/v1/audio/transcriptions'
              }
            />
          </label>
          <div className={css.voiceFieldRow}>
            <label className={css.voiceField}>
              <span>{t('chat.voice.modelLabel')}</span>
              <input
                type="text"
                className={css.voiceInput}
                value={voice.config.customModel}
                onChange={(ev) => { voice.updateConfig({ customModel: ev.target.value }) }}
                placeholder={voice.status?.defaultCustomModel ?? 'whisper-1'}
              />
            </label>
            <label className={css.voiceField}>
              <span>{t('chat.voice.apiKeyLabel')}</span>
              <input
                type="password"
                className={css.voiceInput}
                value={voice.config.customApiKey}
                onChange={(ev) => { voice.updateConfig({ customApiKey: ev.target.value }) }}
                placeholder={t('chat.voice.optional')}
              />
            </label>
          </div>
          <label className={css.voiceCheckbox}>
            <input
              type="checkbox"
              checked={voice.config.autoSend}
              onChange={(ev) => { voice.updateConfig({ autoSend: ev.target.checked }) }}
            />
            <span>{t('chat.voice.autoSend')}</span>
          </label>
        </div>
      )}

      <div className={css.chatComposer}>
        {voice.phase === 'recording' && (
          <div className={css.voiceLiveBanner} data-arch-voice-recording>
            <span className={css.voicePulseDot} />
            <span className={css.voiceLiveTimer}>
              {t('chat.voice.recording')} {formatElapsed(voice.elapsedSec)}
            </span>
            {voice.interimText && (
              <span className={css.voiceInterimText}>{voice.interimText}</span>
            )}
            <button
              type="button"
              className={css.voiceCancelLink}
              onClick={voice.cancel}
            >
              {t('chat.voice.cancel')}
            </button>
          </div>
        )}

        {voice.phase === 'transcribing' && (
          <div className={css.voiceLiveBanner}>
            <span className={css.chatSpinner}>◌</span>
            <span>{t('chat.voice.transcribing')}</span>
            <button
              type="button"
              className={css.voiceCancelLink}
              onClick={voice.cancel}
            >
              {t('chat.voice.cancel')}
            </button>
          </div>
        )}

        {(voice.error !== null || sendError !== null) && (
          <div className={css.chatErrorBanner}>
            <span>{voice.error ?? sendError}</span>
            <button
              type="button"
              className={css.chatCloseBtn}
              onClick={() => {
                voice.clearError()
                setSendError(null)
              }}
              aria-label={t('chat.close')}
            >
              <CloseSmallIcon size={12} />
            </button>
          </div>
        )}

        <div className={css.chatComposerCard}>
          {focus.diagramPath !== null && (
            <div className={css.chatContextRow}>
              <button
                type="button"
                className={`${css.chatContextChip} ${attachContext ? css.chatContextChipOn : ''}`}
                onClick={() => { setAttachContext(v => !v) }}
                title={t('chat.contextTooltip')}
                data-arch-chat-context-toggle
              >
                <FileTargetIcon size={11} />
                <span className={css.chatContextPath}>.arch/{focus.diagramPath}</span>
                {focus.selectedTargets.length > 0 && (
                  <span className={css.chatContextTargets}>
                    · {focus.selectedTargets.slice(0, 2).join(', ')}
                    {focus.selectedTargets.length > 2 ? ` +${focus.selectedTargets.length - 2}` : ''}
                  </span>
                )}
              </button>
            </div>
          )}

          <textarea
            ref={textareaRef}
            className={css.chatTextarea}
            rows={3}
            value={draft}
            onChange={(ev) => { setDraft(ev.target.value) }}
            onKeyDown={handleKeyDown}
            placeholder={t('chat.placeholder')}
            disabled={sending}
            data-arch-chat-input
          />

          <div className={css.chatComposerActions}>
            <div className={css.chatVoiceControls}>
              <button
                type="button"
                className={`${css.chatVoiceBtn} ${voice.phase === 'recording' ? css.chatVoiceBtnRecording : ''}`}
                onClick={() => {
                  if (voice.phase === 'recording') voice.stop()
                  else if (voice.phase === 'idle') void voice.start()
                }}
                disabled={voice.phase === 'transcribing'}
                title={voice.phase === 'recording' ? t('chat.voice.stopTooltip') : t('chat.voice.startTooltip')}
                data-arch-voice-btn
              >
                {voice.phase === 'recording' ? (
                  <>
                    <StopSquareIcon size={11} />
                    <span>{t('chat.voice.stop')}</span>
                  </>
                ) : voice.phase === 'transcribing' ? (
                  <>
                    <span className={css.chatSpinner}>◌</span>
                    <span>{t('chat.voice.transcribingShort')}</span>
                  </>
                ) : (
                  <>
                    <MicIcon size={13} />
                    <span>{t('chat.voice.start')}</span>
                  </>
                )}
              </button>
              <button
                type="button"
                className={`${css.chatVoiceGearBtn} ${voiceSettingsOpen ? css.chatVoiceGearBtnActive : ''}`}
                onClick={() => { setVoiceSettingsOpen(v => !v) }}
                title={`${t('chat.voice.settingsTitle')} (${engineBadgeText})`}
                data-arch-voice-settings-btn
              >
                <SlidersIcon size={12} />
                <span>{engineBadgeText}</span>
              </button>
            </div>

            <div className={css.chatSubmitControls}>
              {running && onStopSession !== undefined && (
                <button
                  type="button"
                  className={css.chatStopBtn}
                  onClick={() => { void onStopSession() }}
                  title={t('chat.stopTooltip')}
                  aria-label={t('chat.stop')}
                  data-arch-chat-stop-btn
                >
                  <StopSquareIcon size={11} />
                  <span>{t('chat.stop')}</span>
                </button>
              )}
              <button
                type="button"
                className={css.chatSendBtn}
                onClick={() => { void sendText(draft) }}
                disabled={sending || draft.trim().length === 0}
                title={t('chat.send')}
                aria-label={t('chat.send')}
                data-arch-chat-send-btn
              >
                {sending ? <span className={css.chatSpinner}>◌</span> : <SendArrowIcon size={14} />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </aside>
  )
}

import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useMemo, useRef, useState, } from 'react';
import { CheckSmallIcon, CloseSmallIcon, FileTargetIcon, MicIcon, SendArrowIcon, SlidersIcon, StopSquareIcon, TerminalSmallIcon, } from "./ArchIcon.js";
import { useVoiceInput, } from "./voice-recorder.js";
import css from './ArchWebView.module.css';
export const CHAT_DOCK_WIDTH_STORAGE_KEY = 'archModel.chatDockWidth.v1';
export const DEFAULT_CHAT_DOCK_WIDTH = 360;
export const MIN_CHAT_DOCK_WIDTH = 260;
export const MAX_CHAT_DOCK_WIDTH = 640;
const MERMAID_KEYWORDS = new Set([
    'flowchart', 'graph', 'subgraph', 'end', 'direction', 'classDef', 'class',
    'style', 'linkStyle', 'click', 'stateDiagram', 'sequenceDiagram', 'classDiagram',
    'erDiagram', 'participant', 'actor', 'note', 'loop', 'alt', 'else', 'opt', 'par',
    'activate', 'deactivate', 'state', 'as', 'TD', 'TB', 'LR', 'RL', 'BT', 'true', 'false',
]);
/**
 * Extract concise technical vocabulary (selected node IDs, diagram filename,
 * Mermaid node IDs & PascalCase/camelCase identifiers) as ASR hotwords so
 * local/cloud speech models accurately transcribe code & architecture terms.
 */
export function buildDiagramVoicePrompt(focus) {
    const seen = new Set();
    const terms = [];
    let totalChars = 0;
    const add = (raw) => {
        const token = raw.trim().replace(/^["'`]+|["'`]+$/g, '');
        if (token.length < 2 || token.length > 48)
            return;
        if (MERMAID_KEYWORDS.has(token))
            return;
        const key = token.toLowerCase();
        if (seen.has(key))
            return;
        if (terms.length >= 36 || totalChars + token.length + 2 > 520)
            return;
        seen.add(key);
        terms.push(token);
        totalChars += token.length + 2;
    };
    for (const target of focus.selectedTargets)
        add(target);
    if (focus.diagramPath !== null) {
        const parts = focus.diagramPath.split('/');
        const file = parts[parts.length - 1];
        if (file)
            add(file);
        for (const seg of parts.slice(0, -1))
            add(seg);
    }
    if (focus.activeProposalId !== null)
        add(focus.activeProposalId);
    const src = focus.diagramMermaid;
    if (src) {
        for (const line of src.split('\n')) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('%%'))
                continue;
            // Node declarations like `AgentChatDock["..."]`, `subgraph ViewStream`, `participant BoardClient`
            const nodeDecl = /^(?:subgraph\s+|participant\s+|actor\s+|class\s+)?([A-Za-z_][A-Za-z0-9_.-]{2,})(?:\s*[\[(<{]|\s+as\s+|\s*$)/.exec(trimmed);
            if (nodeDecl?.[1])
                add(nodeDecl[1]);
            // Technical English identifiers (CamelCase / snake_case / file.ext) inside labels
            const techMatches = trimmed.matchAll(/\b([A-Z][a-z0-9]+[A-Z][A-Za-z0-9]*|[A-Za-z][A-Za-z0-9_-]*\.(?:ts|tsx|js|mmd|json|py|md|sh)|[A-Z]{2,6})\b/g);
            for (const m of techMatches) {
                if (m[1])
                    add(m[1]);
            }
            if (terms.length >= 36)
                break;
        }
    }
    return terms.join(', ');
}
const CONTEXT_TAG_PREFIX = '[架构视图上下文:';
/** Compose outgoing message with an optional crisp single-line diagram focus header. */
export function composeDiagramChatPrompt(text, focus, attachContext) {
    const trimmed = text.trim();
    if (!trimmed)
        return '';
    if (!attachContext || focus.diagramPath === null)
        return trimmed;
    const parts = [`.arch/${focus.diagramPath}`];
    if (focus.activeProposalId !== null) {
        parts.push(`演进方案: ${focus.activeProposalId}`);
    }
    if (focus.selectedTargets.length > 0) {
        parts.push(`选中节点: ${focus.selectedTargets.join(', ')}`);
    }
    return `${CONTEXT_TAG_PREFIX} ${parts.join(' | ')}]\n${trimmed}`;
}
/** Split our own auto-prepended diagram context tag from a user message for clean bubble display. */
export function splitDiagramContextHeader(raw) {
    if (!raw.startsWith(CONTEXT_TAG_PREFIX)) {
        return { contextTag: null, body: raw };
    }
    const nl = raw.indexOf('\n');
    if (nl < 0)
        return { contextTag: null, body: raw };
    const firstLine = raw.slice(0, nl).trim();
    if (!firstLine.endsWith(']'))
        return { contextTag: null, body: raw };
    return {
        contextTag: firstLine.slice(CONTEXT_TAG_PREFIX.length, -1).trim(),
        body: raw.slice(nl + 1),
    };
}
function extractTextFromContentBlocks(blocks) {
    if (!Array.isArray(blocks))
        return '';
    const parts = [];
    for (const block of blocks) {
        if (block !== null && typeof block === 'object' && 'type' in block) {
            const typed = block;
            if (typed.type === 'text' && typeof typed.text === 'string') {
                parts.push(typed.text);
            }
        }
    }
    return parts.join('\n').trim();
}
function formatElapsed(seconds) {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
function loadDockWidth() {
    if (typeof window === 'undefined' || !window.localStorage)
        return DEFAULT_CHAT_DOCK_WIDTH;
    try {
        const raw = Number(window.localStorage.getItem(CHAT_DOCK_WIDTH_STORAGE_KEY));
        if (Number.isFinite(raw) && raw >= MIN_CHAT_DOCK_WIDTH && raw <= MAX_CHAT_DOCK_WIDTH) {
            return raw;
        }
    }
    catch {
        // ignore
    }
    return DEFAULT_CHAT_DOCK_WIDTH;
}
function engineLabelKey(engine) {
    switch (engine) {
        case 'host': return 'chat.voice.engineHost';
        case 'custom': return 'chat.voice.engineCustom';
        case 'browser': return 'chat.voice.engineBrowser';
        case 'unconfigured': return 'chat.voice.engineUnconfigured';
    }
}
function renderInlineMarkdown(text) {
    const nodes = [];
    const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^)]+\))/g;
    let lastIndex = 0;
    let match;
    let key = 0;
    while ((match = pattern.exec(text)) !== null) {
        if (match.index > lastIndex) {
            nodes.push(text.slice(lastIndex, match.index));
        }
        const token = match[0];
        if (token.startsWith('`') && token.endsWith('`')) {
            nodes.push(_jsx("code", { className: css.chatInlineCode, children: token.slice(1, -1) }, key++));
        }
        else if (token.startsWith('**') && token.endsWith('**')) {
            nodes.push(_jsx("strong", { children: renderInlineMarkdown(token.slice(2, -2)) }, key++));
        }
        else if (token.startsWith('[')) {
            const sep = token.indexOf('](');
            const label = token.slice(1, sep);
            const href = token.slice(sep + 2, -1);
            nodes.push(_jsx("a", { href: href, target: "_blank", rel: "noopener noreferrer", className: css.chatLink, children: label }, key++));
        }
        lastIndex = match.index + token.length;
    }
    if (lastIndex < text.length) {
        nodes.push(text.slice(lastIndex));
    }
    return nodes;
}
function CompactMarkdown({ text }) {
    const segments = text.split(/(```[\s\S]*?```)/g);
    return (_jsx(_Fragment, { children: segments.map((segment, idx) => {
            if (segment.startsWith('```') && segment.endsWith('```')) {
                const inner = segment.slice(3, -3);
                const firstNl = inner.indexOf('\n');
                const code = firstNl >= 0 ? inner.slice(firstNl + 1) : inner;
                return (_jsx("pre", { className: css.chatCodeBlock, children: _jsx("code", { children: code.replace(/\n$/, '') }) }, idx));
            }
            const lines = segment.split('\n');
            return (_jsx("div", { className: css.chatTextSegment, children: lines.map((line, lineIdx) => {
                    const heading = /^(#{1,4})\s+(.+)$/.exec(line);
                    if (heading !== null) {
                        return (_jsx("div", { className: css.chatHeading, children: renderInlineMarkdown(heading[2] ?? '') }, lineIdx));
                    }
                    const list = /^(\s*[-*+]|\s*\d+\.)\s+(.+)$/.exec(line);
                    if (list !== null) {
                        return (_jsxs("div", { className: css.chatListItem, children: [_jsx("span", { className: css.chatListBullet, children: list[1]?.trim() }), _jsx("span", { children: renderInlineMarkdown(list[2] ?? '') })] }, lineIdx));
                    }
                    if (line.trim().length === 0) {
                        return _jsx("div", { className: css.chatBlankLine }, lineIdx);
                    }
                    return _jsx("div", { children: renderInlineMarkdown(line) }, lineIdx);
                }) }, idx));
        }) }));
}
function AssistantBlocksView({ blocks, t, }) {
    const items = [];
    blocks.forEach((block, idx) => {
        if (block.kind === 'reasoning' && block.text.trim().length > 0) {
            items.push(_jsxs("details", { className: css.chatReasoning, children: [_jsx("summary", { className: css.chatReasoningSummary, children: t('chat.reasoning') }), _jsx("div", { className: css.chatReasoningBody, children: block.text })] }, `r-${idx}`));
        }
        else if (block.kind === 'text' && block.text.trim().length > 0) {
            items.push(_jsx("div", { className: css.chatMarkdown, children: _jsx(CompactMarkdown, { text: block.text }) }, `t-${idx}`));
        }
        else if (block.kind === 'tool-call') {
            items.push(_jsxs("span", { className: css.chatToolPill, children: [_jsx(TerminalSmallIcon, { size: 11 }), _jsx("span", { children: block.name })] }, `tc-${block.callId || idx}`));
        }
    });
    if (items.length === 0)
        return null;
    return _jsx(_Fragment, { children: items });
}
export function AgentChatDock(props) {
    const { running, legacy, focus, wire, onSendMessage, onStopSession, onClose, t, } = props;
    const [width, setWidth] = useState(() => loadDockWidth());
    const [draft, setDraft] = useState('');
    const [sending, setSending] = useState(false);
    const [sendError, setSendError] = useState(null);
    const [attachContext, setAttachContext] = useState(true);
    const [voiceSettingsOpen, setVoiceSettingsOpen] = useState(false);
    const [pinnedToBottom, setPinnedToBottom] = useState(true);
    const scrollRef = useRef(null);
    const textareaRef = useRef(null);
    const resizingRef = useRef(null);
    const sendText = useCallback(async (rawText) => {
        const prompt = composeDiagramChatPrompt(rawText, focus, attachContext);
        if (!prompt || sending)
            return;
        setSending(true);
        setSendError(null);
        try {
            const ok = await onSendMessage(prompt);
            if (ok) {
                setDraft('');
                setPinnedToBottom(true);
            }
            else {
                setSendError(t('chat.sendFailed'));
            }
        }
        catch (err) {
            setSendError(err instanceof Error ? err.message : t('chat.sendFailed'));
        }
        finally {
            setSending(false);
        }
    }, [attachContext, focus, onSendMessage, sending, t]);
    const voicePrompt = useMemo(() => buildDiagramVoicePrompt(focus), [focus]);
    const voice = useVoiceInput({
        wire,
        prompt: voicePrompt,
        onTranscript: (text, autoSend) => {
            if (autoSend) {
                const combined = draft.trim() ? `${draft.trim()} ${text}` : text;
                void sendText(combined);
            }
            else {
                setDraft(prev => (prev.trim() ? `${prev.trim()} ${text}` : text));
                requestAnimationFrame(() => { textareaRef.current?.focus(); });
            }
        },
    });
    const engineBadgeText = useMemo(() => {
        if (voice.effectiveEngine === 'custom') {
            const modelName = voice.config.customModel.trim() || voice.status?.defaultCustomModel?.trim();
            if (modelName && modelName !== 'whisper-1')
                return modelName;
        }
        return t(engineLabelKey(voice.effectiveEngine));
    }, [t, voice.config.customModel, voice.effectiveEngine, voice.status?.defaultCustomModel]);
    // Auto-scroll when pinned to bottom
    const nodes = legacy?.nodes ?? [];
    const partial = legacy?.partial ?? null;
    const runningCalls = legacy?.runningCalls ?? [];
    const streamSignature = useMemo(() => {
        const lastNode = nodes.length > 0 ? nodes[nodes.length - 1] : undefined;
        const partialLen = partial?.blocks.reduce((sum, b) => (sum + (b.kind === 'text' || b.kind === 'reasoning' ? b.text.length : 1)), 0) ?? 0;
        return `${nodes.length}:${lastNode?.seq ?? 0}:${partialLen}:${runningCalls.length}:${running ? 1 : 0}`;
    }, [nodes, partial, runningCalls.length, running]);
    useEffect(() => {
        if (!pinnedToBottom)
            return;
        const el = scrollRef.current;
        if (el !== null) {
            el.scrollTop = el.scrollHeight;
        }
    }, [pinnedToBottom, streamSignature]);
    const handleScroll = useCallback(() => {
        const el = scrollRef.current;
        if (el === null)
            return;
        const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
        setPinnedToBottom(distanceFromBottom <= 36);
    }, []);
    // Resize handle drag
    const handleResizeStart = useCallback((ev) => {
        ev.preventDefault();
        resizingRef.current = { startX: ev.clientX, startWidth: width };
        const onMove = (moveEvent) => {
            const state = resizingRef.current;
            if (state === null)
                return;
            const delta = state.startX - moveEvent.clientX;
            const next = Math.max(MIN_CHAT_DOCK_WIDTH, Math.min(MAX_CHAT_DOCK_WIDTH, Math.round(state.startWidth + delta)));
            setWidth(next);
        };
        const onUp = () => {
            resizingRef.current = null;
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            setWidth((finalW) => {
                try {
                    window.localStorage.setItem(CHAT_DOCK_WIDTH_STORAGE_KEY, String(finalW));
                }
                catch { /* ignore */ }
                return finalW;
            });
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    }, [width]);
    const handleKeyDown = useCallback((ev) => {
        if (ev.nativeEvent.isComposing || ev.keyCode === 229)
            return;
        if (ev.key === 'Enter' && !ev.shiftKey) {
            ev.preventDefault();
            void sendText(draft);
        }
        else if (ev.key === 'Escape' && voice.phase === 'recording') {
            ev.preventDefault();
            voice.cancel();
        }
    }, [draft, sendText, voice]);
    const visibleMessages = useMemo(() => {
        const out = [];
        for (const node of nodes) {
            if (node.kind === 'user' || node.kind === 'steering') {
                const text = extractTextFromContentBlocks(node.content);
                if (!text)
                    continue;
                const { contextTag, body } = splitDiagramContextHeader(text);
                out.push(_jsxs("div", { className: css.chatMsgUser, children: [contextTag !== null && (_jsxs("div", { className: css.chatMsgContextTag, children: [_jsx(FileTargetIcon, { size: 11 }), _jsx("span", { children: contextTag })] })), _jsx("div", { className: css.chatMsgUserBody, children: body })] }, `u-${node.seq}`));
            }
            else if (node.kind === 'assistant') {
                const content = _jsx(AssistantBlocksView, { blocks: node.blocks, t: t });
                const hasVisible = node.blocks.some((b) => (b.kind === 'text' && b.text.trim().length > 0)
                    || (b.kind === 'reasoning' && b.text.trim().length > 0)
                    || b.kind === 'tool-call');
                if (!hasVisible)
                    continue;
                out.push(_jsxs("div", { className: css.chatMsgAssistant, children: [content, node.interrupted && (_jsx("span", { className: css.chatInterruptedTag, children: t('chat.interrupted') }))] }, `a-${node.seq}`));
            }
            else if (node.kind === 'tool-result') {
                out.push(_jsxs("div", { className: `${css.chatToolRow} ${node.isError ? css.chatToolRowError : ''}`, title: node.name, children: [_jsx("span", { className: css.chatToolRowIcon, children: node.isError ? _jsx(CloseSmallIcon, { size: 11 }) : _jsx(CheckSmallIcon, { size: 11 }) }), _jsx("span", { className: css.chatToolName, children: node.name || 'tool' })] }, `tr-${node.seq}`));
            }
            else if (node.kind === 'turn-error') {
                out.push(_jsx("div", { className: css.chatTurnError, children: node.message || node.code || t('chat.turnError') }, `err-${node.seq}`));
            }
        }
        return out;
    }, [nodes, t]);
    return (_jsxs("aside", { className: css.chatDock, style: { width }, "data-arch-chat-dock": true, "aria-label": t('chat.title'), children: [_jsx("div", { className: css.chatResizeHandle, onMouseDown: handleResizeStart, title: t('chat.resizeTooltip'), role: "separator", "aria-orientation": "vertical" }), _jsxs("div", { className: css.chatHeader, children: [_jsxs("div", { className: css.chatHeaderLeft, children: [_jsx("span", { className: `${css.chatStatusDot} ${running ? css.chatStatusDotRunning : ''}` }), _jsx("span", { className: css.chatTitle, children: t('chat.title') }), _jsx("span", { className: css.chatStatusLabel, children: running ? t('chat.statusRunning') : t('chat.statusIdle') })] }), _jsx("button", { type: "button", className: css.chatCloseBtn, onClick: onClose, title: t('chat.close'), "aria-label": t('chat.close'), children: _jsx(CloseSmallIcon, { size: 13 }) })] }), _jsx("div", { ref: scrollRef, className: css.chatMessages, onScroll: handleScroll, "data-arch-chat-messages": true, children: visibleMessages.length === 0 && partial === null && runningCalls.length === 0 ? (_jsxs("div", { className: css.chatEmpty, children: [_jsx("div", { className: css.chatEmptyTitle, children: t('chat.emptyTitle') }), _jsx("div", { className: css.chatEmptyHint, children: t('chat.emptyHint') })] })) : (_jsxs(_Fragment, { children: [visibleMessages, partial !== null && (_jsx("div", { className: `${css.chatMsgAssistant} ${css.chatMsgStreaming}`, children: _jsx(AssistantBlocksView, { blocks: partial.blocks, t: t }) })), runningCalls.map(call => (_jsxs("div", { className: `${css.chatToolRow} ${css.chatToolRowRunning}`, children: [_jsx("span", { className: css.chatSpinner, children: "\u25CC" }), _jsx("span", { className: css.chatToolName, children: call.name })] }, `rc-${call.callId}`)))] })) }), !pinnedToBottom && (_jsxs("button", { type: "button", className: css.chatJumpBottom, onClick: () => {
                    setPinnedToBottom(true);
                    if (scrollRef.current !== null) {
                        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
                    }
                }, children: ["\u2193 ", t('chat.jumpBottom')] })), voiceSettingsOpen && (_jsxs("div", { className: css.voiceSettingsPopover, "data-arch-voice-settings": true, children: [_jsxs("div", { className: css.voiceSettingsHeader, children: [_jsx("span", { children: t('chat.voice.settingsTitle') }), _jsx("button", { type: "button", className: css.chatCloseBtn, onClick: () => { setVoiceSettingsOpen(false); }, "aria-label": t('chat.close'), children: _jsx(CloseSmallIcon, { size: 13 }) })] }), _jsxs("label", { className: css.voiceField, children: [_jsx("span", { children: t('chat.voice.engineLabel') }), _jsxs("select", { className: css.voiceSelect, value: voice.config.providerMode, onChange: (ev) => {
                                    voice.updateConfig({ providerMode: ev.target.value });
                                }, children: [_jsx("option", { value: "auto", children: t('chat.voice.modeAuto') }), _jsxs("option", { value: "host", disabled: !voice.status?.hostSpeechAvailable, children: [t('chat.voice.modeHost'), !voice.status?.hostSpeechAvailable ? ` (${t('chat.voice.notInstalled')})` : ''] }), _jsx("option", { value: "custom", children: t('chat.voice.modeCustom') }), _jsx("option", { value: "browser", disabled: !voice.hasBrowserSpeech, children: t('chat.voice.modeBrowser') })] })] }), _jsxs("label", { className: css.voiceField, children: [_jsx("span", { children: t('chat.voice.languageLabel') }), _jsxs("select", { className: css.voiceSelect, value: voice.config.language, onChange: (ev) => { voice.updateConfig({ language: ev.target.value }); }, children: [_jsx("option", { value: "zh", children: "\u4E2D\u6587 (zh)" }), _jsx("option", { value: "en", children: "English (en)" }), _jsx("option", { value: "auto", children: t('chat.voice.langAuto') })] })] }), _jsxs("label", { className: css.voiceField, children: [_jsx("span", { children: t('chat.voice.endpointLabel') }), _jsx("input", { type: "text", className: css.voiceInput, value: voice.config.customEndpoint, onChange: (ev) => { voice.updateConfig({ customEndpoint: ev.target.value }); }, placeholder: voice.status?.customAsrConfigured
                                    ? t('chat.voice.endpointConfiguredByHost')
                                    : 'https://api.openai.com/v1/audio/transcriptions' })] }), _jsxs("div", { className: css.voiceFieldRow, children: [_jsxs("label", { className: css.voiceField, children: [_jsx("span", { children: t('chat.voice.modelLabel') }), _jsx("input", { type: "text", className: css.voiceInput, value: voice.config.customModel, onChange: (ev) => { voice.updateConfig({ customModel: ev.target.value }); }, placeholder: voice.status?.defaultCustomModel ?? 'whisper-1' })] }), _jsxs("label", { className: css.voiceField, children: [_jsx("span", { children: t('chat.voice.apiKeyLabel') }), _jsx("input", { type: "password", className: css.voiceInput, value: voice.config.customApiKey, onChange: (ev) => { voice.updateConfig({ customApiKey: ev.target.value }); }, placeholder: t('chat.voice.optional') })] })] }), _jsxs("label", { className: css.voiceCheckbox, children: [_jsx("input", { type: "checkbox", checked: voice.config.autoSend, onChange: (ev) => { voice.updateConfig({ autoSend: ev.target.checked }); } }), _jsx("span", { children: t('chat.voice.autoSend') })] })] })), _jsxs("div", { className: css.chatComposer, children: [voice.phase === 'recording' && (_jsxs("div", { className: css.voiceLiveBanner, "data-arch-voice-recording": true, children: [_jsx("span", { className: css.voicePulseDot }), _jsxs("span", { className: css.voiceLiveTimer, children: [t('chat.voice.recording'), " ", formatElapsed(voice.elapsedSec)] }), voice.interimText && (_jsx("span", { className: css.voiceInterimText, children: voice.interimText })), _jsx("button", { type: "button", className: css.voiceCancelLink, onClick: voice.cancel, children: t('chat.voice.cancel') })] })), voice.phase === 'transcribing' && (_jsxs("div", { className: css.voiceLiveBanner, children: [_jsx("span", { className: css.chatSpinner, children: "\u25CC" }), _jsx("span", { children: t('chat.voice.transcribing') }), _jsx("button", { type: "button", className: css.voiceCancelLink, onClick: voice.cancel, children: t('chat.voice.cancel') })] })), (voice.error !== null || sendError !== null) && (_jsxs("div", { className: css.chatErrorBanner, children: [_jsx("span", { children: voice.error ?? sendError }), _jsx("button", { type: "button", className: css.chatCloseBtn, onClick: () => {
                                    voice.clearError();
                                    setSendError(null);
                                }, "aria-label": t('chat.close'), children: _jsx(CloseSmallIcon, { size: 12 }) })] })), _jsxs("div", { className: css.chatComposerCard, children: [focus.diagramPath !== null && (_jsx("div", { className: css.chatContextRow, children: _jsxs("button", { type: "button", className: `${css.chatContextChip} ${attachContext ? css.chatContextChipOn : ''}`, onClick: () => { setAttachContext(v => !v); }, title: t('chat.contextTooltip'), "data-arch-chat-context-toggle": true, children: [_jsx(FileTargetIcon, { size: 11 }), _jsxs("span", { className: css.chatContextPath, children: [".arch/", focus.diagramPath] }), focus.selectedTargets.length > 0 && (_jsxs("span", { className: css.chatContextTargets, children: ["\u00B7 ", focus.selectedTargets.slice(0, 2).join(', '), focus.selectedTargets.length > 2 ? ` +${focus.selectedTargets.length - 2}` : ''] }))] }) })), _jsx("textarea", { ref: textareaRef, className: css.chatTextarea, rows: 3, value: draft, onChange: (ev) => { setDraft(ev.target.value); }, onKeyDown: handleKeyDown, placeholder: t('chat.placeholder'), disabled: sending, "data-arch-chat-input": true }), _jsxs("div", { className: css.chatComposerActions, children: [_jsxs("div", { className: css.chatVoiceControls, children: [_jsx("button", { type: "button", className: `${css.chatVoiceBtn} ${voice.phase === 'recording' ? css.chatVoiceBtnRecording : ''}`, onClick: () => {
                                                    if (voice.phase === 'recording')
                                                        voice.stop();
                                                    else if (voice.phase === 'idle')
                                                        void voice.start();
                                                }, disabled: voice.phase === 'transcribing', title: voice.phase === 'recording' ? t('chat.voice.stopTooltip') : t('chat.voice.startTooltip'), "data-arch-voice-btn": true, children: voice.phase === 'recording' ? (_jsxs(_Fragment, { children: [_jsx(StopSquareIcon, { size: 11 }), _jsx("span", { children: t('chat.voice.stop') })] })) : voice.phase === 'transcribing' ? (_jsxs(_Fragment, { children: [_jsx("span", { className: css.chatSpinner, children: "\u25CC" }), _jsx("span", { children: t('chat.voice.transcribingShort') })] })) : (_jsxs(_Fragment, { children: [_jsx(MicIcon, { size: 13 }), _jsx("span", { children: t('chat.voice.start') })] })) }), _jsxs("button", { type: "button", className: `${css.chatVoiceGearBtn} ${voiceSettingsOpen ? css.chatVoiceGearBtnActive : ''}`, onClick: () => { setVoiceSettingsOpen(v => !v); }, title: `${t('chat.voice.settingsTitle')} (${engineBadgeText})`, "data-arch-voice-settings-btn": true, children: [_jsx(SlidersIcon, { size: 12 }), _jsx("span", { children: engineBadgeText })] })] }), _jsxs("div", { className: css.chatSubmitControls, children: [running && onStopSession !== undefined && (_jsxs("button", { type: "button", className: css.chatStopBtn, onClick: () => { void onStopSession(); }, title: t('chat.stopTooltip'), "aria-label": t('chat.stop'), "data-arch-chat-stop-btn": true, children: [_jsx(StopSquareIcon, { size: 11 }), _jsx("span", { children: t('chat.stop') })] })), _jsx("button", { type: "button", className: css.chatSendBtn, onClick: () => { void sendText(draft); }, disabled: sending || draft.trim().length === 0, title: t('chat.send'), "aria-label": t('chat.send'), "data-arch-chat-send-btn": true, children: sending ? _jsx("span", { className: css.chatSpinner, children: "\u25CC" }) : _jsx(SendArrowIcon, { size: 14 }) })] })] })] })] })] }));
}
//# sourceMappingURL=AgentChatDock.js.map
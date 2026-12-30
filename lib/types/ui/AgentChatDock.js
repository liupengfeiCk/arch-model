import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useMemo, useRef, useState, } from 'react';
import { CheckSmallIcon, CloseSmallIcon, FileTargetIcon, ImagePlusIcon, MicIcon, SendArrowIcon, SlidersIcon, StopSquareIcon, TerminalSmallIcon, VoiceStopIcon, } from "./ArchIcon.js";
import { useVoiceInput, } from "./voice-recorder.js";
import css from './ArchWebView.module.css';
import { admitImageFiles, classifyPendingInteraction, collectAssistantImages, collectContentImages, collectPendingEchoes, nodeCarriesRequestId, sendPreparedImages, } from "./chat-host.js";
import { groupSelectionItems, selectionItemKey, } from "./selection-context.js";
export const CHAT_DOCK_WIDTH_STORAGE_KEY = 'archModel.chatDockWidth.v1';
export const DEFAULT_CHAT_DOCK_WIDTH = 360;
export const MIN_CHAT_DOCK_WIDTH = 260;
export const MAX_CHAT_DOCK_WIDTH = 640;
/** Prefer explicit selection items; accept the legacy single-diagram shape for callers/tests. */
export function selectionItemsOfFocus(focus) {
    if (focus.selectionItems !== undefined)
        return focus.selectionItems;
    if (focus.diagramPath === null || focus.selectedTargets.length === 0)
        return [];
    return focus.selectedTargets.map(nodeId => ({
        kind: 'node',
        diagramPath: focus.diagramPath,
        nodeId,
    }));
}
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
    const items = selectionItemsOfFocus(focus);
    for (const item of items) {
        if (item.kind === 'node')
            add(item.nodeId);
        const parts = item.diagramPath.split('/');
        const file = parts[parts.length - 1];
        if (file)
            add(file);
        for (const seg of parts.slice(0, -1))
            add(seg);
    }
    if (items.length > 0 && focus.activeProposalId !== null)
        add(focus.activeProposalId);
    const src = focus.diagramMermaid;
    const sourceSelected = focus.diagramPath !== null
        && items.some(item => item.diagramPath === focus.diagramPath);
    if (src && sourceSelected) {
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
    const items = selectionItemsOfFocus(focus);
    if (!attachContext || items.length === 0)
        return trimmed;
    const groups = groupSelectionItems(items);
    const parts = [];
    groups.forEach((group, index) => {
        parts.push(`.arch/${group.diagramPath}`);
        if (index === 0 && focus.activeProposalId !== null) {
            parts.push(`演进方案: ${focus.activeProposalId}`);
        }
        if (group.whole)
            parts.push('整图');
        if (group.nodes.length > 0) {
            parts.push(`选中节点: ${group.nodes.join(', ')}`);
        }
    });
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
const displayScopeTokens = new WeakMap();
let nextDisplayScopeToken = 0;
function displayScopeToken(value) {
    if (value === null || value === undefined)
        return 'none';
    if (typeof value === 'object' || typeof value === 'function') {
        const object = value;
        const existing = displayScopeTokens.get(object);
        if (existing !== undefined)
            return String(existing);
        const token = ++nextDisplayScopeToken;
        displayScopeTokens.set(object, token);
        return String(token);
    }
    return `v:${String(value)}`;
}
function DurableImageThumb({ source, loader, t, }) {
    const [url, setUrl] = useState(null);
    const [failed, setFailed] = useState(false);
    const attachment = source.attachment;
    const label = source.label ?? attachment.name ?? t('chat.image.fallbackName');
    useEffect(() => {
        let alive = true;
        setUrl(null);
        setFailed(false);
        if (loader === null) {
            setFailed(true);
            return;
        }
        loader.load(attachment).then((resolved) => { if (alive)
            setUrl(resolved); }, () => { if (alive)
            setFailed(true); });
        return () => { alive = false; };
    }, [attachment, loader]);
    if (failed) {
        return _jsxs("span", { className: css.chatImageFallback, "data-arch-image-error": true, children: [label, " \u00B7 ", t('chat.image.loadFailed')] });
    }
    if (url === null)
        return _jsx("span", { className: css.chatImageFallback, children: label });
    return _jsx("img", { className: css.chatImageThumb, src: url, alt: label, onError: () => { setFailed(true); } });
}
function PreviewImageThumb({ source, t, }) {
    const [failedUrl, setFailedUrl] = useState(null);
    const name = source.preview.name ?? t('chat.image.fallbackName');
    if (failedUrl === source.preview.url) {
        return _jsxs("span", { className: css.chatImageFallback, children: [name, " \u00B7 ", t('chat.image.loadFailed')] });
    }
    return (_jsx("img", { className: css.chatImageThumb, src: source.preview.url, alt: name, onError: () => { setFailedUrl(source.preview.url); } }));
}
export function ChatImageGroup({ images, imageHost, t, }) {
    if (images.length === 0)
        return null;
    const loader = imageHost?.loader ?? null;
    const displayScope = imageHost === undefined
        ? 'none'
        : [
            displayScopeToken(imageHost.sessionId),
            displayScopeToken(imageHost.binding),
            displayScopeToken(imageHost.capability),
            displayScopeToken(loader),
            displayScopeToken(imageHost.renderImages),
        ].join('.');
    const loadImage = ((attachment) => (loader === null ? Promise.reject(new Error('image loader unavailable')) : loader.load(attachment)));
    if (loader !== null) {
        loadImage.peek = attachment => loader.peek(attachment);
    }
    if (imageHost?.renderImages !== undefined) {
        return (_jsx("div", { className: css.chatImageGroup, "data-arch-chat-images": true, children: imageHost.renderImages({ images, loadImage }) }, displayScope));
    }
    return (_jsx("div", { className: css.chatImageGroup, "data-arch-chat-images": true, children: images.map((source, index) => {
            if ('preview' in source) {
                return _jsx(PreviewImageThumb, { source: source, t: t }, `preview-${displayScope}-${index}`);
            }
            return (_jsx(DurableImageThumb, { source: source, loader: loader, t: t }, `durable-${displayScope}-${source.attachment.attachmentId}`));
        }) }, displayScope));
}
function clipboardImageFiles(data) {
    if (data === null)
        return [];
    const files = Array.from(data.files ?? []);
    const imageFiles = files.filter(file => file.type.startsWith('image/'));
    if (imageFiles.length > 0)
        return imageFiles;
    const images = [];
    for (const item of Array.from(data.items ?? [])) {
        if (item.kind !== 'file' || !item.type.startsWith('image/'))
            continue;
        const file = item.getAsFile();
        if (file !== null)
            images.push(file);
    }
    return images;
}
function PendingInteractionDetail({ interaction, t, submitting, onAnswer, onApproval, }) {
    const questions = (interaction.questions ?? []).filter(question => question.question.trim().length > 0);
    const [selectedByQuestion, setSelectedByQuestion] = useState({});
    useEffect(() => {
        setSelectedByQuestion({});
    }, [interaction.key]);
    if (questions.length > 0) {
        const hasMultiSelect = questions.some(question => question.multiSelect === true);
        const allSelected = questions.every(question => (selectedByQuestion[question.id]?.length ?? 0) > 0);
        return (_jsxs("div", { className: css.chatPendingContent, "data-arch-pending-content": true, children: [questions.map((question, index) => {
                    const options = (question.options ?? []).filter(option => option.label.trim().length > 0);
                    const selected = selectedByQuestion[question.id] ?? [];
                    const choose = (label) => {
                        if (submitting || onAnswer === undefined)
                            return;
                        const nextSelection = question.multiSelect === true
                            ? selected.includes(label)
                                ? selected.filter(value => value !== label)
                                : [...selected, label]
                            : [label];
                        const next = { ...selectedByQuestion, [question.id]: nextSelection };
                        setSelectedByQuestion(next);
                        if (question.multiSelect === true)
                            return;
                        if (questions.length === 1) {
                            onAnswer([{ id: question.id, selected: nextSelection }]);
                            return;
                        }
                        if (!hasMultiSelect && questions.every(item => (next[item.id]?.length ?? 0) > 0)) {
                            onAnswer(questions.map(item => ({ id: item.id, selected: [...(next[item.id] ?? [])] })));
                        }
                    };
                    return (_jsxs("div", { className: css.chatPendingQuestion, "data-arch-pending-question": true, children: [_jsx("div", { children: question.question }), options.length > 0 && (_jsx("div", { className: css.chatPendingOptions, "data-arch-pending-options": true, children: options.map((option, optionIndex) => (_jsx("button", { type: "button", className: `${css.chatPendingOption} ${selected.includes(option.label) ? css.chatPendingOptionSelected : ''}`, "data-arch-pending-option": option.label, "aria-pressed": selected.includes(option.label), disabled: submitting || onAnswer === undefined, onClick: () => { choose(option.label); }, children: option.label }, `${optionIndex}-${option.label}`))) }))] }, `${index}-${question.question}`));
                }), hasMultiSelect && (_jsxs("div", { className: css.chatPendingActions, children: [_jsx("button", { type: "button", className: css.chatPendingAction, "data-arch-pending-submit-answer": true, disabled: submitting || onAnswer === undefined || !allSelected, onClick: () => {
                                if (submitting || onAnswer === undefined || !allSelected)
                                    return;
                                onAnswer(questions.map(question => ({
                                    id: question.id,
                                    selected: [...(selectedByQuestion[question.id] ?? [])],
                                })));
                            }, children: t('chat.pending.submitAnswer') }), !allSelected && (_jsx("div", { className: css.chatPendingMeta, "data-arch-pending-selection-hint": true, children: t('chat.pending.selectOptions') }))] }))] }));
    }
    const action = interaction.toolName?.trim() ?? '';
    const reason = (interaction.reason ?? interaction.displayReason?.en ?? '').trim();
    if (action.length > 0 || reason.length > 0 || interaction.kind === 'approval') {
        return (_jsxs("div", { className: css.chatPendingContent, "data-arch-pending-content": true, children: [action.length > 0 && (_jsxs("div", { className: css.chatPendingMeta, "data-arch-pending-approval-action": true, children: [_jsxs("span", { children: [t('chat.pending.approvalAction'), ": "] }), _jsx("span", { children: action })] })), reason.length > 0 && (_jsxs("div", { className: css.chatPendingMeta, "data-arch-pending-approval-reason": true, children: [_jsxs("span", { children: [t('chat.pending.approvalReason'), ": "] }), _jsx("span", { children: reason })] })), action.length === 0 && reason.length === 0 && (_jsx("div", { className: css.chatPendingMeta, "data-arch-pending-placeholder": true, children: t('chat.pending.unknownDetail') })), interaction.kind === 'approval' && (_jsxs("div", { className: css.chatPendingActions, "data-arch-pending-approval-actions": true, children: [_jsx("button", { type: "button", className: css.chatPendingAction, "data-arch-pending-approve": true, disabled: submitting || onApproval === undefined, onClick: () => {
                                if (submitting || onApproval === undefined)
                                    return;
                                onApproval('allowed-once');
                            }, children: t('chat.pending.approve') }), _jsx("button", { type: "button", className: css.chatPendingAction, "data-arch-pending-reject": true, disabled: submitting || onApproval === undefined, onClick: () => {
                                if (submitting || onApproval === undefined)
                                    return;
                                onApproval('rejected');
                            }, children: t('chat.pending.reject') })] }))] }));
    }
    return (_jsx("div", { className: css.chatPendingContent, "data-arch-pending-placeholder": true, children: t('chat.pending.unknownDetail') }));
}
export function AgentChatDock(props) {
    const { running, legacy, focus, wire, onSendMessage, onStopSession, onClose, focusSignal, onRemoveSelection, onClearSelection, t, imageHost, pendingInteraction, onSubmitQuestionAnswer, onSubmitApprovalDecision, onRevealMainChat, feedback, pendingSubmissions, } = props;
    const [width, setWidth] = useState(() => loadDockWidth());
    const [draft, setDraft] = useState('');
    const [sending, setSending] = useState(false);
    const [sendError, setSendError] = useState(null);
    const [attachContext, setAttachContext] = useState(true);
    const [voiceSettingsOpen, setVoiceSettingsOpen] = useState(false);
    const [composerNotice, setComposerNotice] = useState(null);
    const [pinnedToBottom, setPinnedToBottom] = useState(true);
    const [draftImages, setDraftImages] = useState([]);
    const [uploads, setUploads] = useState({});
    const [pendingCollapsed, setPendingCollapsed] = useState(false);
    const [pendingError, setPendingError] = useState(null);
    const [pendingSubmitting, setPendingSubmitting] = useState(false);
    const [pendingAnswered, setPendingAnswered] = useState(false);
    const [pendingCanRetry, setPendingCanRetry] = useState(false);
    const pendingBusyRef = useRef(false);
    const pendingRetryRef = useRef(null);
    const [feedbackError, setFeedbackError] = useState(null);
    const scrollRef = useRef(null);
    const textareaRef = useRef(null);
    const resizingRef = useRef(null);
    const fileInputRef = useRef(null);
    const draftImagesRef = useRef(draftImages);
    useEffect(() => {
        if ((focusSignal ?? 0) > 0) {
            textareaRef.current?.focus();
        }
    }, [focusSignal]);
    const draftOwnerCapability = imageHost?.capability ?? null;
    const draftOwnerKey = imageHost?.sessionId ?? '';
    const previousDraftOwnerRef = useRef({ key: draftOwnerKey, capability: draftOwnerCapability });
    useEffect(() => {
        const previous = previousDraftOwnerRef.current;
        if (previous.key !== draftOwnerKey || previous.capability !== draftOwnerCapability) {
            previousDraftOwnerRef.current = { key: draftOwnerKey, capability: draftOwnerCapability };
            draftImagesRef.current = [];
            setDraftImages([]);
        }
    }, [draftOwnerCapability, draftOwnerKey]);
    useEffect(() => () => {
        if (draftOwnerCapability !== null) {
            for (const item of draftImagesRef.current) {
                try {
                    draftOwnerCapability.conversation.releaseDraftAttachment(item.id);
                }
                catch {
                    // Session teardown may already have released the draft registry.
                }
            }
        }
        draftImagesRef.current = [];
    }, [draftOwnerCapability, draftOwnerKey]);
    useEffect(() => {
        setPendingCollapsed(false);
        setPendingError(null);
        pendingBusyRef.current = false;
        pendingRetryRef.current = null;
        setPendingSubmitting(false);
        setPendingAnswered(false);
        setPendingCanRetry(false);
    }, [pendingInteraction?.key]);
    const submitPending = (action) => {
        if (pendingBusyRef.current)
            return;
        pendingBusyRef.current = true;
        pendingRetryRef.current = null;
        setPendingSubmitting(true);
        setPendingCanRetry(false);
        setPendingError(null);
        void Promise.resolve().then(action).then(() => {
            pendingBusyRef.current = false;
            pendingRetryRef.current = null;
            setPendingSubmitting(false);
            setPendingAnswered(true);
            setPendingCanRetry(false);
            setPendingError(null);
        }, () => {
            pendingBusyRef.current = false;
            pendingRetryRef.current = () => { submitPending(action); };
            setPendingSubmitting(false);
            setPendingCanRetry(true);
            setPendingError(t('chat.pending.submitFailed'));
        });
    };
    const uploadCapability = imageHost?.capability ?? null;
    useEffect(() => {
        if (uploadCapability === null) {
            setUploads({});
            return;
        }
        setUploads(uploadCapability.readUploads());
        return uploadCapability.subscribeUploads(() => { setUploads(uploadCapability.readUploads()); });
    }, [uploadCapability]);
    useEffect(() => {
        const capability = imageHost?.capability ?? null;
        if (capability === null || sending || draftImages.length === 0)
            return;
        const failed = draftImages.filter((item) => {
            const upload = uploads[item.id];
            return upload?.status === 'error';
        });
        if (failed.length === 0)
            return;
        for (const item of failed) {
            try {
                capability.conversation.releaseDraftAttachment(item.id);
            }
            catch {
                // Best-effort per-item release; a failed release must not keep sibling failures.
            }
        }
        const failedIds = new Set(failed.map(item => item.id));
        const next = draftImagesRef.current.filter(item => !failedIds.has(item.id));
        draftImagesRef.current = next;
        setDraftImages(next);
        setSendError(t('chat.image.uploadFailed'));
    }, [draftImages, imageHost, sending, t, uploads]);
    const canUploadImages = imageHost !== undefined
        && imageHost.capability !== null
        && imageHost.binding !== undefined
        && imageHost.permission
        && imageHost.eligible
        && !imageHost.busy;
    const intakeImageFiles = useCallback((files, directories) => {
        if (imageHost === undefined || files.length === 0)
            return;
        if (imageHost.capability === null)
            return;
        if (sending) {
            setSendError(t('chat.image.notAvailable'));
            return;
        }
        // Filter (image only; no directories) precedes session admission.
        const filtered = admitImageFiles(files, { directories });
        if (!filtered.ok) {
            setSendError(t(filtered.error ?? 'image.nonImage'));
            return;
        }
        const capability = imageHost.capability;
        if (capability === null || imageHost.binding === undefined)
            return;
        const liveBusy = ['adjudicating', 'submitting', 'sending', 'unavailable'].includes(capability.readInputPhase(imageHost.binding));
        if (!canUploadImages || !imageHost.eligible || !imageHost.permission
            || liveBusy || capability.readComposerBlock(imageHost.binding)) {
            setSendError(t('chat.image.notAvailable'));
            return;
        }
        const existing = draftImagesRef.current;
        const existingBytes = existing.reduce((sum, item) => sum + item.file.size, 0);
        const admission = admitImageFiles(files, {
            limits: imageHost.limits,
            directories,
            existingImageCount: existing.length,
            existingImageBytes: existingBytes,
        });
        if (!admission.ok) {
            setSendError(t(admission.error ?? 'image.nonImage'));
            return;
        }
        setSendError(null);
        const created = [];
        try {
            for (const file of admission.files) {
                const batch = capability.conversation.createDrafts(imageHost.sessionId, [file], imageHost.uploadImages);
                const first = batch[0];
                if (first === undefined || first.kind !== 'image') {
                    for (const item of batch) {
                        try {
                            capability.conversation.releaseDraftAttachment(item.id);
                        }
                        catch { /* best-effort */ }
                    }
                    throw new Error('image draft was not created');
                }
                created.push({ id: first.id, file, previewUrl: first.previewUrl, name: file.name });
            }
            const next = [...draftImagesRef.current, ...created];
            draftImagesRef.current = next;
            setDraftImages(next);
        }
        catch {
            for (const item of created) {
                try {
                    capability.conversation.releaseDraftAttachment(item.id);
                }
                catch { /* best-effort */ }
            }
            setSendError(t('chat.sendFailed'));
        }
    }, [canUploadImages, imageHost, sending, t]);
    const voicePrompt = useMemo(() => buildDiagramVoicePrompt(focus), [focus]);
    const selectionItems = useMemo(() => selectionItemsOfFocus(focus), [focus]);
    const selectionGroups = useMemo(() => groupSelectionItems(selectionItems), [selectionItems]);
    const sendTextRef = useRef(null);
    const voice = useVoiceInput({
        wire,
        prompt: voicePrompt,
        onTranscript: (text, autoSend) => {
            if (autoSend) {
                const combined = draft.trim() ? `${draft.trim()} ${text}` : text;
                if (running || sending) {
                    setDraft(prev => (prev.trim() ? `${prev.trim()} ${text}` : text));
                    setComposerNotice(t('chat.voice.autoFallbackBusy'));
                    requestAnimationFrame(() => { textareaRef.current?.focus(); });
                    return;
                }
                void sendTextRef.current?.(combined);
            }
            else {
                setDraft(prev => (prev.trim() ? `${prev.trim()} ${text}` : text));
                setComposerNotice(null);
                requestAnimationFrame(() => { textareaRef.current?.focus(); });
            }
        },
    });
    const voiceBusy = voice.phase === 'recording' || voice.phase === 'transcribing';
    const voicePermissionBlocked = voice.permissionDenied === true;
    const voiceUnavailable = voice.effectiveEngine === 'unconfigured' || voicePermissionBlocked;
    const voiceUnavailableHint = voicePermissionBlocked
        ? t('chat.voice.permissionHint')
        : t('chat.voice.unavailableHint');
    const voiceUnavailableShort = voicePermissionBlocked
        ? t('chat.voice.permissionUnavailableShort')
        : t('chat.voice.unavailableShort');
    const imagesReady = draftImages.length > 0 && draftImages.every((item) => {
        if (imageHost?.uploadImages !== true)
            return true;
        const upload = uploads[item.id];
        return upload === undefined || upload.status === 'ready';
    });
    const hasContent = draft.trim().length > 0 || imagesReady;
    const canSend = hasContent && !sending && !voiceBusy;
    const sendText = useCallback(async (rawText) => {
        const prompt = composeDiagramChatPrompt(rawText, focus, attachContext);
        if (sending || (rawText.trim().length === 0 && !imagesReady))
            return;
        setComposerNotice(null);
        setSending(true);
        setSendError(null);
        try {
            if (draftImages.length > 0) {
                const host = imageHost;
                if (host === undefined || host.capability === null || host.binding === undefined) {
                    setSendError(t('chat.image.hostUnavailable'));
                    return;
                }
                const attachmentIds = draftImages.map(item => item.id);
                // From here ownership of pre-accept release moves to sendPreparedImages,
                // so an unmount cannot revoke drafts after Host acceptance.
                draftImagesRef.current = [];
                const result = await sendPreparedImages({
                    capability: host.capability,
                    binding: host.binding,
                    attachmentIds,
                    text: prompt,
                    uploadImages: host.uploadImages,
                });
                if (result.ok) {
                    // Accepted ids now belong to the official echo; never release them.
                    draftImagesRef.current = [];
                    setDraftImages([]);
                    setDraft('');
                    setPinnedToBottom(true);
                }
                else {
                    // Unaccepted drafts were released; keep only the text draft.
                    draftImagesRef.current = [];
                    setDraftImages([]);
                    setSendError(result.stage === 'upload' ? t('chat.image.uploadFailed') : t('chat.sendFailed'));
                }
                return;
            }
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
    }, [attachContext, draftImages, focus, imageHost, imagesReady, onSendMessage, sending, t]);
    sendTextRef.current = sendText;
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
            if (canSend)
                void sendText(draft);
        }
        else if (ev.key === 'Escape' && voice.phase === 'recording') {
            ev.preventDefault();
            voice.cancel();
        }
    }, [canSend, draft, sendText, voice]);
    const visibleMessages = useMemo(() => {
        const out = [];
        for (const node of nodes) {
            if (node.kind === 'user' || node.kind === 'steering') {
                const text = extractTextFromContentBlocks(node.content);
                const nodeImages = collectContentImages(node.content);
                if (!text && nodeImages.length === 0)
                    continue;
                const { contextTag, body } = splitDiagramContextHeader(text);
                out.push(_jsxs("div", { className: css.chatMsgUser, children: [contextTag !== null && (_jsxs("div", { className: css.chatMsgContextTag, children: [_jsx(FileTargetIcon, { size: 11 }), _jsx("span", { children: contextTag })] })), _jsx(ChatImageGroup, { images: nodeImages, imageHost: imageHost, t: t }), body.length > 0 && _jsx("div", { className: css.chatMsgUserBody, children: body })] }, `u-${node.seq}`));
            }
            else if (node.kind === 'assistant') {
                const assistantImages = collectAssistantImages(node.blocks);
                const content = (_jsxs(_Fragment, { children: [_jsx(AssistantBlocksView, { blocks: node.blocks, t: t }), _jsx(ChatImageGroup, { images: assistantImages, imageHost: imageHost, t: t })] }));
                const hasVisible = node.blocks.some((b) => (b.kind === 'text' && b.text.trim().length > 0)
                    || (b.kind === 'reasoning' && b.text.trim().length > 0)
                    || b.kind === 'tool-call'
                    || (b.kind === 'image' && collectAssistantImages([b]).length > 0));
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
    }, [imageHost, nodes, t]);
    const pendingEchoes = useMemo(() => {
        return collectPendingEchoes(pendingSubmissions ?? [])
            .filter(echo => !nodes.some(node => nodeCarriesRequestId(node, echo.requestId)));
    }, [nodes, pendingSubmissions]);
    const pendingKind = classifyPendingInteraction(pendingInteraction?.kind);
    return (_jsxs("aside", { className: css.chatDock, style: { width }, "data-arch-chat-dock": true, "data-drop-zone": true, "aria-label": t('chat.title'), onDragOver: (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
        }, onDrop: (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            if (ev.dataTransfer === null)
                return;
            const items = Array.from(ev.dataTransfer.items ?? []);
            const hasDirectory = items.some((item) => {
                const entry = item
                    .webkitGetAsEntry?.();
                return entry?.isDirectory === true;
            });
            if (hasDirectory) {
                if (imageHost !== undefined && imageHost.capability !== null) {
                    setSendError(t('image.directory'));
                }
                return;
            }
            const directories = new Set();
            for (const item of items) {
                const entry = item
                    .webkitGetAsEntry?.();
                if (entry?.isDirectory === true) {
                    const file = item.getAsFile();
                    if (file !== null)
                        directories.add(file);
                }
            }
            intakeImageFiles(Array.from(ev.dataTransfer.files), directories);
        }, onPaste: (ev) => {
            if (imageHost === undefined || imageHost.capability === null || imageHost.binding === undefined)
                return;
            const files = clipboardImageFiles(ev.clipboardData);
            if (files.length === 0)
                return;
            ev.preventDefault();
            intakeImageFiles(files);
        }, children: [_jsx("div", { className: css.chatResizeHandle, onMouseDown: handleResizeStart, title: t('chat.resizeTooltip'), role: "separator", "aria-orientation": "vertical" }), pendingInteraction !== undefined && !pendingAnswered && (_jsxs("div", { className: `${css.chatPendingCard} ${pendingCollapsed ? css.chatPendingCardCollapsed : ''}`, "data-arch-pending-card": true, "data-pending-kind": pendingKind, "aria-busy": pendingSubmitting, role: "status", children: [_jsxs("div", { className: css.chatPendingRow, children: [_jsx("span", { className: css.chatPendingLabel, children: pendingKind === 'approval'
                                    ? t('chat.pending.approval')
                                    : pendingKind === 'question'
                                        ? t('chat.pending.question')
                                        : t('chat.pending.unknown') }), _jsx("button", { type: "button", className: css.chatPendingToggle, "aria-expanded": !pendingCollapsed, onClick: () => { setPendingCollapsed(value => !value); }, children: pendingCollapsed ? t('chat.pending.expand') : t('chat.pending.collapse') }), !pendingCollapsed && (_jsx("button", { type: "button", className: css.chatPendingReveal, onClick: () => {
                                    setPendingError(null);
                                    if (onRevealMainChat === undefined) {
                                        setPendingError(t('chat.pending.revealFailed'));
                                        return;
                                    }
                                    void onRevealMainChat().then((result) => { if (!result.ok)
                                        setPendingError(t('chat.pending.revealFailed')); }, () => { setPendingError(t('chat.pending.revealFailed')); });
                                }, children: t('chat.pending.reveal') }))] }), !pendingCollapsed && (_jsx(PendingInteractionDetail, { interaction: pendingInteraction, t: t, submitting: pendingSubmitting, onAnswer: onSubmitQuestionAnswer === undefined
                            ? undefined
                            : (answers) => {
                                submitPending(() => onSubmitQuestionAnswer(pendingInteraction.key, answers));
                            }, onApproval: onSubmitApprovalDecision === undefined
                            ? undefined
                            : (decision) => {
                                submitPending(() => onSubmitApprovalDecision(pendingInteraction.key, decision));
                            } })), !pendingCollapsed && pendingSubmitting && (_jsx("div", { className: css.chatPendingMeta, "data-arch-pending-submitting": true, children: t('chat.pending.submitting') })), pendingError !== null && (_jsx("div", { className: css.chatErrorBanner, role: "alert", "data-arch-pending-error": true, children: _jsx("span", { children: pendingError }) })), !pendingCollapsed && pendingCanRetry && !pendingSubmitting && (_jsx("button", { type: "button", className: css.chatPendingReveal, "data-arch-pending-retry": true, onClick: () => {
                            const retry = pendingRetryRef.current;
                            if (retry !== null)
                                retry();
                        }, children: t('chat.pending.retry') }))] })), _jsxs("div", { className: css.chatHeader, children: [_jsxs("div", { className: css.chatHeaderLeft, children: [_jsx("span", { className: `${css.chatStatusDot} ${running ? css.chatStatusDotRunning : ''}` }), _jsx("span", { className: css.chatTitle, children: t('chat.title') }), _jsx("span", { className: css.chatStatusLabel, children: running ? t('chat.statusRunning') : t('chat.statusIdle') })] }), feedback?.available === true && (_jsx("button", { type: "button", className: css.chatFeedbackBtn, "data-arch-chat-feedback-btn": true, onClick: () => {
                            setFeedbackError(null);
                            void Promise.resolve(feedback.open()).then((opened) => { if (!opened)
                                setFeedbackError(t('chat.feedbackFailed')); }, () => { setFeedbackError(t('chat.feedbackFailed')); });
                        }, children: t('chat.feedback') })), _jsx("button", { type: "button", className: css.chatCloseBtn, onClick: onClose, title: t('chat.close'), "aria-label": t('chat.close'), children: _jsx(CloseSmallIcon, { size: 13 }) })] }), feedbackError !== null && (_jsx("div", { className: css.chatErrorBanner, role: "alert", "data-arch-feedback-error": true, children: _jsx("span", { children: feedbackError }) })), _jsx("div", { ref: scrollRef, className: css.chatMessages, onScroll: handleScroll, "data-arch-chat-messages": true, children: visibleMessages.length === 0 && pendingEchoes.length === 0 && partial === null && runningCalls.length === 0 ? (_jsxs("div", { className: css.chatEmpty, children: [_jsx("div", { className: css.chatEmptyTitle, children: t('chat.emptyTitle') }), _jsx("div", { className: css.chatEmptyHint, children: t('chat.emptyHint') })] })) : (_jsxs(_Fragment, { children: [visibleMessages, pendingEchoes.map((echo) => {
                            const { contextTag, body } = splitDiagramContextHeader(echo.text);
                            return (_jsxs("div", { className: css.chatMsgUser, "data-arch-pending-echo": true, children: [contextTag !== null && (_jsxs("div", { className: css.chatMsgContextTag, children: [_jsx(FileTargetIcon, { size: 11 }), _jsx("span", { children: contextTag })] })), _jsx(ChatImageGroup, { images: echo.images, imageHost: imageHost, t: t }), body.length > 0 && _jsx("div", { className: css.chatMsgUserBody, children: body })] }, `echo-${echo.requestId}`));
                        }), partial !== null && (_jsx("div", { className: `${css.chatMsgAssistant} ${css.chatMsgStreaming}`, children: _jsx(AssistantBlocksView, { blocks: partial.blocks, t: t }) })), runningCalls.map(call => (_jsxs("div", { className: `${css.chatToolRow} ${css.chatToolRowRunning}`, children: [_jsx("span", { className: css.chatSpinner, children: "\u25CC" }), _jsx("span", { className: css.chatToolName, children: call.name })] }, `rc-${call.callId}`)))] })) }), !pinnedToBottom && (_jsxs("button", { type: "button", className: css.chatJumpBottom, onClick: () => {
                    setPinnedToBottom(true);
                    if (scrollRef.current !== null) {
                        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
                    }
                }, children: ["\u2193 ", t('chat.jumpBottom')] })), voiceSettingsOpen && (_jsxs("div", { className: css.voiceSettingsPopover, "data-arch-voice-settings": true, children: [_jsxs("div", { className: css.voiceSettingsHeader, children: [_jsx("span", { children: t('chat.voice.settingsTitle') }), _jsx("button", { type: "button", className: css.chatCloseBtn, onClick: () => { setVoiceSettingsOpen(false); }, "aria-label": t('chat.close'), children: _jsx(CloseSmallIcon, { size: 13 }) })] }), _jsxs("div", { className: `${css.voiceStatusLine} ${voiceUnavailable ? css.voiceStatusUnavailable : ''}`, "data-arch-voice-engine-label": true, children: [_jsxs("span", { children: [t('chat.voice.currentEngine'), ": ", voice.effectiveEngine === 'unconfigured' ? t('chat.voice.engineUnconfigured') : engineBadgeText] }), voiceUnavailable && (_jsx("span", { children: voiceUnavailableHint }))] }), _jsxs("label", { className: css.voiceField, children: [_jsx("span", { children: t('chat.voice.engineLabel') }), _jsxs("select", { className: css.voiceSelect, value: voice.config.providerMode, onChange: (ev) => {
                                    voice.updateConfig({ providerMode: ev.target.value });
                                }, children: [_jsx("option", { value: "auto", children: t('chat.voice.modeAuto') }), _jsxs("option", { value: "host", disabled: !voice.status?.hostSpeechAvailable, children: [t('chat.voice.modeHost'), !voice.status?.hostSpeechAvailable ? ` (${t('chat.voice.notInstalled')})` : ''] }), _jsx("option", { value: "custom", children: t('chat.voice.modeCustom') }), _jsx("option", { value: "browser", disabled: !voice.hasBrowserSpeech, children: t('chat.voice.modeBrowser') })] })] }), _jsxs("label", { className: css.voiceField, children: [_jsx("span", { children: t('chat.voice.languageLabel') }), _jsxs("select", { className: css.voiceSelect, value: voice.config.language, onChange: (ev) => { voice.updateConfig({ language: ev.target.value }); }, children: [_jsx("option", { value: "zh", children: "\u4E2D\u6587 (zh)" }), _jsx("option", { value: "en", children: "English (en)" }), _jsx("option", { value: "auto", children: t('chat.voice.langAuto') })] })] }), _jsxs("label", { className: css.voiceField, children: [_jsx("span", { children: t('chat.voice.endpointLabel') }), _jsx("input", { type: "text", className: css.voiceInput, value: voice.config.customEndpoint, onChange: (ev) => { voice.updateConfig({ customEndpoint: ev.target.value }); }, placeholder: voice.status?.customAsrConfigured
                                    ? t('chat.voice.endpointConfiguredByHost')
                                    : 'https://api.openai.com/v1/audio/transcriptions' })] }), _jsxs("div", { className: css.voiceFieldRow, children: [_jsxs("label", { className: css.voiceField, children: [_jsx("span", { children: t('chat.voice.modelLabel') }), _jsx("input", { type: "text", className: css.voiceInput, value: voice.config.customModel, onChange: (ev) => { voice.updateConfig({ customModel: ev.target.value }); }, placeholder: voice.status?.defaultCustomModel ?? 'whisper-1' })] }), _jsxs("label", { className: css.voiceField, children: [_jsx("span", { children: t('chat.voice.apiKeyLabel') }), _jsx("input", { type: "password", className: css.voiceInput, value: voice.config.customApiKey, onChange: (ev) => { voice.updateConfig({ customApiKey: ev.target.value }); }, placeholder: t('chat.voice.optional') })] })] }), _jsxs("label", { className: css.voiceCheckbox, children: [_jsx("input", { type: "checkbox", checked: voice.config.autoSend, onChange: (ev) => { voice.updateConfig({ autoSend: ev.target.checked }); } }), _jsx("span", { children: t('chat.voice.autoSend') })] })] })), _jsxs("div", { className: css.chatComposer, children: [voice.phase === 'recording' && (_jsxs("div", { className: css.voiceLiveBanner, "data-arch-voice-recording": true, children: [_jsx("span", { className: css.voicePulseDot }), _jsxs("span", { className: css.voiceLiveTimer, children: [t('chat.voice.recording'), " ", formatElapsed(voice.elapsedSec)] }), voice.interimText && (_jsx("span", { className: css.voiceInterimText, children: voice.interimText })), _jsx("button", { type: "button", className: css.voiceCancelLink, onClick: voice.cancel, children: t('chat.voice.cancel') })] })), voice.phase === 'transcribing' && (_jsxs("div", { className: css.voiceLiveBanner, children: [_jsx("span", { className: css.chatSpinner, children: "\u25CC" }), _jsx("span", { children: t('chat.voice.transcribing') }), _jsx("button", { type: "button", className: css.voiceCancelLink, onClick: voice.cancel, children: t('chat.voice.cancel') })] })), (voice.error !== null || sendError !== null) && (_jsxs("div", { className: css.chatErrorBanner, children: [_jsx("span", { children: voice.error ?? sendError }), _jsx("button", { type: "button", className: css.chatCloseBtn, onClick: () => {
                                    voice.clearError();
                                    setSendError(null);
                                }, "aria-label": t('chat.close'), children: _jsx(CloseSmallIcon, { size: 12 }) })] })), _jsxs("div", { className: css.chatComposerCard, children: [composerNotice !== null && (_jsxs("div", { className: css.chatComposerNotice, role: "status", "data-arch-composer-notice": true, children: [_jsx("span", { children: composerNotice }), _jsx("button", { type: "button", className: css.chatNoticeClose, onClick: () => { setComposerNotice(null); }, "aria-label": t('chat.close'), children: _jsx(CloseSmallIcon, { size: 11 }) })] })), selectionGroups.length > 0 && (_jsxs("div", { className: `${css.chatContextRow} ${css.chatContextShelf} ${selectionItems.length === 1 ? css.chatContextShelfCompact : ''}`, "data-arch-selection-context": true, "data-arch-selection-count": selectionItems.length, "data-arch-selection-compact": selectionItems.length === 1 ? 'true' : undefined, role: "group", "aria-label": t('selection.shelf'), children: [_jsxs("span", { className: css.chatContextCount, "data-arch-selection-count-label": true, children: [selectionItems.length, "/12"] }), _jsxs("button", { type: "button", className: `${css.chatContextChip} ${attachContext ? css.chatContextChipOn : ''}`, onClick: () => { setAttachContext(v => !v); }, title: t('chat.contextTooltip'), "data-arch-chat-context-toggle": true, children: [_jsx(FileTargetIcon, { size: 11 }), _jsx("span", { children: attachContext ? t('chat.contextOn') : t('chat.contextOff') })] }), selectionGroups.map(group => (_jsxs("span", { className: css.chatContextGroup, "data-arch-selection-group": group.diagramPath, children: [_jsxs("span", { className: css.chatContextPath, children: [".arch/", group.diagramPath] }), group.whole && (_jsxs("button", { type: "button", className: css.chatSelectionChip, "data-arch-selection-remove": true, "data-arch-selection-key": selectionItemKey({ kind: 'diagram', diagramPath: group.diagramPath }), onClick: () => { onRemoveSelection?.(selectionItemKey({ kind: 'diagram', diagramPath: group.diagramPath })); }, children: [t('chat.whole'), " \u00D7"] })), group.nodes.map(nodeId => {
                                                const key = selectionItemKey({ kind: 'node', diagramPath: group.diagramPath, nodeId });
                                                return (_jsxs("button", { type: "button", className: css.chatSelectionChip, "data-arch-selection-remove": true, "data-arch-selection-key": key, onClick: () => { onRemoveSelection?.(key); }, children: [nodeId, " \u00D7"] }, key));
                                            })] }, group.diagramPath))), _jsx("button", { type: "button", className: css.chatSelectionClear, "data-arch-selection-clear": true, onClick: () => { onClearSelection?.(); }, children: t('chat.clearSelection') })] })), imageHost !== undefined && imageHost.capability === null && (_jsx("div", { className: css.chatImageHint, "data-arch-image-unavailable": true, children: t('chat.image.hostUnavailable') })), draftImages.length > 0 && (_jsxs("div", { className: css.chatImageTray, "data-arch-image-tray": true, "data-arch-upload-tray": imageHost?.uploadImages === true && draftImages.some(item => uploads[item.id] !== undefined) ? 'true' : undefined, role: "group", "aria-label": t('chat.image.tray'), children: [_jsxs("span", { className: css.chatImageCount, "data-arch-image-count": true, children: [t('chat.image.count'), " ", draftImages.length] }), _jsx("div", { className: css.chatImageStrip, children: draftImages.map(item => {
                                            const upload = imageHost?.uploadImages === true
                                                ? uploads[item.id]
                                                : undefined;
                                            const status = upload === undefined
                                                ? undefined
                                                : upload.status === 'ready'
                                                    ? 'ready'
                                                    : upload.status === 'error'
                                                        ? 'error'
                                                        : 'uploading';
                                            return (_jsxs("span", { className: css.chatImageChip, children: [item.previewUrl.length > 0 && (_jsx("img", { className: css.chatImageChipThumb, src: item.previewUrl, alt: item.name })), _jsx("span", { className: css.chatImageChipName, children: item.name }), status !== undefined && (_jsx("span", { className: css.chatImageChipStatus, "data-arch-upload-status": status, children: status === 'uploading'
                                                            ? t('chat.image.uploading')
                                                            : status === 'ready'
                                                                ? t('chat.image.uploadReady')
                                                                : t('chat.image.uploadFailed') })), _jsx("button", { type: "button", className: css.chatImageRemove, "aria-label": `${t('chat.image.remove')} ${item.name}`, disabled: sending, onClick: () => {
                                                            if (imageHost?.capability !== null && imageHost?.capability !== undefined) {
                                                                try {
                                                                    imageHost.capability.conversation.releaseDraftAttachment(item.id);
                                                                }
                                                                catch {
                                                                    // Draft may already be gone with its binding.
                                                                }
                                                            }
                                                            const next = draftImagesRef.current.filter(entry => entry.id !== item.id);
                                                            draftImagesRef.current = next;
                                                            setDraftImages(next);
                                                        }, children: "\u00D7" })] }, item.id));
                                        }) })] })), _jsx("textarea", { ref: textareaRef, className: css.chatTextarea, rows: 3, value: draft, onChange: (ev) => { setDraft(ev.target.value); }, onKeyDown: handleKeyDown, placeholder: t('chat.placeholder'), disabled: sending, "data-arch-chat-input": true }), _jsxs("div", { className: css.chatComposerActions, "data-arch-composer-toolbar": true, children: [_jsxs("div", { className: css.chatVoiceControls, "data-arch-chat-toolbar-left": true, children: [canUploadImages && (_jsxs(_Fragment, { children: [_jsx("input", { ref: fileInputRef, type: "file", accept: (imageHost?.limits?.mediaTypes ?? ['image/png', 'image/jpeg', 'image/webp', 'image/gif']).join(','), multiple: true, hidden: true, "data-arch-image-input": true, onChange: (ev) => {
                                                            const picked = Array.from(ev.target.files ?? []);
                                                            ev.target.value = '';
                                                            intakeImageFiles(picked);
                                                        } }), _jsx("button", { type: "button", className: css.chatImageAddBtn, onClick: () => { fileInputRef.current?.click(); }, title: t('chat.image.add'), "aria-label": t('chat.image.add'), disabled: sending, "data-arch-image-add-btn": true, children: _jsx(ImagePlusIcon, { size: 13 }) })] })), _jsxs("button", { type: "button", className: `${css.chatVoiceBtn} ${voice.phase === 'recording' ? css.chatVoiceBtnRecording : ''} ${voiceUnavailable ? css.chatVoiceBtnUnavailable : ''}`, onClick: () => {
                                                    if (voiceUnavailable) {
                                                        setComposerNotice(voiceUnavailableHint);
                                                        void voice.start();
                                                    }
                                                    else if (voice.phase === 'recording')
                                                        voice.stop();
                                                    else if (voice.phase === 'idle')
                                                        void voice.start();
                                                }, "aria-disabled": voiceUnavailable || voice.phase === 'transcribing', title: voiceUnavailable
                                                    ? voiceUnavailableHint
                                                    : voice.phase === 'recording'
                                                        ? t('chat.voice.stopRecordingTooltip')
                                                        : voice.phase === 'transcribing'
                                                            ? t('chat.voice.transcribing')
                                                            : t('chat.voice.startTooltip'), "aria-label": voiceUnavailable
                                                    ? voiceUnavailableHint
                                                    : voice.phase === 'recording'
                                                        ? t('chat.voice.stopRecording')
                                                        : voice.phase === 'transcribing'
                                                            ? t('chat.voice.transcribing')
                                                            : t('chat.voice.start'), "data-arch-voice-btn": true, "data-arch-voice-state": voiceUnavailable ? 'unavailable' : voice.phase, "data-arch-voice-action": voice.phase === 'recording'
                                                    ? 'stop-recording'
                                                    : voice.phase === 'transcribing'
                                                        ? 'transcribing'
                                                        : 'start-voice', children: [voice.phase === 'recording' ? (_jsxs(_Fragment, { children: [_jsx(VoiceStopIcon, { size: 12 }), _jsx("span", { className: css.chatToolbarLabel, children: t('chat.voice.stopRecordingShort') })] })) : voice.phase === 'transcribing' ? (_jsxs(_Fragment, { children: [_jsx("span", { className: css.chatSpinner, children: "\u25CC" }), _jsx("span", { className: css.chatToolbarLabel, children: t('chat.voice.transcribingShort') })] })) : (_jsxs(_Fragment, { children: [_jsx(MicIcon, { size: 13 }), _jsx("span", { className: css.chatToolbarLabel, children: voiceUnavailable ? voiceUnavailableShort : t('chat.voice.start') })] })), voiceUnavailable && (_jsx("span", { className: css.chatVoiceUnavailableDot, "data-arch-voice-unavailable": true, "aria-hidden": "true", children: "!" }))] }), _jsx("button", { type: "button", className: `${css.chatVoiceGearBtn} ${voiceSettingsOpen ? css.chatVoiceGearBtnActive : ''}`, onClick: () => { setVoiceSettingsOpen(v => !v); }, title: t('chat.voice.settingsTitle'), "aria-label": t('chat.voice.settingsTitle'), "data-arch-voice-settings-btn": true, children: _jsx(SlidersIcon, { size: 12 }) })] }), _jsxs("div", { className: css.chatSubmitControls, "data-arch-chat-toolbar-right": true, children: [onStopSession !== undefined && (_jsx("div", { className: css.chatStopSlot, "data-arch-chat-stop-slot": true, children: running && (_jsxs("button", { type: "button", className: css.chatStopBtn, onClick: () => { void onStopSession(); }, title: t('chat.stopGenerationTooltip'), "aria-label": t('chat.stopGeneration'), "data-arch-chat-stop-btn": true, children: [_jsx(StopSquareIcon, { size: 11 }), _jsx("span", { className: css.chatToolbarLabel, children: t('chat.stopGenerationShort') })] })) })), _jsx("button", { type: "button", className: css.chatSendBtn, onClick: () => { if (canSend)
                                                    void sendText(draft); }, disabled: !canSend, title: sending ? t('chat.sendingTooltip') : t('chat.send'), "aria-label": sending ? t('chat.sending') : t('chat.send'), "data-arch-chat-send-btn": true, children: sending ? _jsx("span", { className: css.chatSpinner, children: "\u25CC" }) : _jsx(SendArrowIcon, { size: 14 }) })] })] })] })] })] }));
}

/**
 * SVG node discovery, target resolution, and non-destructive three-corner overlay rendering
 * for Mermaid diagrams:
 * - Top-Left:     Git visual diff badges (`+` added emerald, `~` modified amber + hover before→after)
 * - Top-Right:    Collaboration annotation pins (`①` / `①·2` with reply counts) & multi-node dashed frames
 * - Bottom-Right: Clickable drill-down link indicators (`↗` sky-blue badge)
 *
 * Supports `flowchart`, `classDiagram`, `stateDiagram-v2`, and `sequenceDiagram`.
 * @module dsh-harness-arch-model-bundle/ui/svg-annotations
 */
const SVG_NS = 'http://www.w3.org/2000/svg';
export function kindPalette(kind) {
    switch (kind) {
        case 'proposal':
            return { stroke: '#10b981', fill: 'rgba(16, 185, 129, 0.11)', badgeBg: '#059669' };
        case 'impl':
            return { stroke: '#06b6d4', fill: 'rgba(6, 182, 212, 0.12)', badgeBg: '#0891b2' };
        case 'drift':
            return { stroke: '#ef4444', fill: 'rgba(239, 68, 68, 0.11)', badgeBg: '#dc2626' };
        case 'commonality':
            return { stroke: '#a855f7', fill: 'rgba(168, 85, 247, 0.11)', badgeBg: '#9333ea' };
        case 'accidental':
            return { stroke: '#ec4899', fill: 'rgba(236, 72, 153, 0.12)', badgeBg: '#db2777' };
        case 'question':
            return { stroke: '#3b82f6', fill: 'rgba(59, 130, 246, 0.11)', badgeBg: '#2563eb' };
        case 'design':
        default:
            return { stroke: '#f59e0b', fill: 'rgba(245, 158, 11, 0.11)', badgeBg: '#d97706' };
    }
}
function cleanLabel(raw) {
    return (raw ?? '').replace(/\s+/g, ' ').trim();
}
/**
 * Extract the logical Mermaid node/class/state ID from a Mermaid SVG element's DOM `id`.
 * Mermaid v11 prefixes DOM IDs with the `<svg id>` (e.g. `arch-mmd-123-1-flowchart-SaveNoCleanup-9`).
 */
export function extractNodeIdFromDomId(domId, diagramId = '') {
    if (domId.length === 0)
        return null;
    const normalized = diagramId.length > 0 && domId.startsWith(`${diagramId}-`)
        ? domId.slice(diagramId.length + 1)
        : domId;
    const fc = /(?:^|-)flowchart-(.+)-\d+$/.exec(normalized);
    if (fc !== null && fc[1])
        return fc[1];
    const cls = /(?:^|-)classId-(.+)-\d+$/.exec(normalized);
    if (cls !== null && cls[1])
        return cls[1];
    const st = /(?:^|-)state-(.+)-\d+$/.exec(normalized);
    if (st !== null && st[1]) {
        if (st[1] === 'root_start' || st[1] === 'root_end')
            return null;
        return st[1];
    }
    const er = /(?:^|-)entity-(.+)-\d+$/.exec(normalized);
    if (er !== null && er[1])
        return er[1];
    return normalized;
}
/**
 * Stamp `data-arch-node-id` and `data-arch-node-label` on interactive Mermaid SVG elements
 * so users can click to annotate and `%% @review` / Git diff targets resolve reliably.
 */
export function stampInteractiveTargets(svgEl) {
    const index = new Map();
    const diagramId = svgEl.getAttribute('id') ?? '';
    const register = (el, id, label) => {
        const cleanId = id.trim();
        if (cleanId.length === 0)
            return;
        el.setAttribute('data-arch-node-id', cleanId);
        if (label.length > 0) {
            el.setAttribute('data-arch-node-label', label.slice(0, 120));
        }
        if (!index.has(cleanId)) {
            index.set(cleanId, el);
        }
    };
    // 1. Flowchart / classDiagram / stateDiagram / erDiagram nodes & entities.
    const nodeEls = svgEl.querySelectorAll('g.node[id], g.statediagram-state[id], g[id*="entity-"]');
    for (const el of nodeEls) {
        const dataId = el.getAttribute('data-id') ?? '';
        const domId = el.getAttribute('id') ?? '';
        const nodeId = dataId.length > 0 ? dataId : extractNodeIdFromDomId(domId, diagramId);
        if (nodeId === null)
            continue;
        const erLabel = domId.includes('entity-')
            ? el.querySelector('text.entityLabel, .er.entityLabel, .nodeLabel, text')?.textContent
            : undefined;
        register(el, nodeId, cleanLabel(erLabel ?? el.textContent));
    }
    // 2. Flowchart subgraphs & composite state clusters.
    const clusterEls = svgEl.querySelectorAll('g.cluster[id], g.statediagram-cluster[id]');
    for (const el of clusterEls) {
        const dataId = el.getAttribute('data-id') ?? '';
        const domId = el.getAttribute('id') ?? '';
        const clusterId = dataId.length > 0 ? dataId : extractNodeIdFromDomId(domId, diagramId);
        if (clusterId === null || /^subGraph\d+$/i.test(clusterId))
            continue;
        const labelEl = el.querySelector('.cluster-label, .nodeLabel, text');
        register(el, clusterId, cleanLabel(labelEl?.textContent ?? clusterId));
    }
    // 3. Sequence diagram participants (Mermaid v11 `data-et="participant"` + fallback `rect.actor-top[name]`).
    const participantGroups = svgEl.querySelectorAll('g[data-et="participant"][data-id]');
    for (const g of participantGroups) {
        const name = g.getAttribute('data-id') ?? '';
        if (name.length === 0)
            continue;
        register(g, name, cleanLabel(g.textContent) || name);
    }
    const actorTopRects = svgEl.querySelectorAll('rect.actor-top[name]');
    for (const rect of actorTopRects) {
        const name = rect.getAttribute('name') ?? '';
        if (name.length === 0 || index.has(name))
            continue;
        const parentG = rect.parentElement;
        const targetEl = parentG !== null && parentG.tagName.toLowerCase() === 'g' ? parentG : rect;
        register(targetEl, name, cleanLabel(targetEl.textContent) || name);
    }
    // 4. Sequence diagram message steps (`#1`, `#2`, ...).
    const messageTexts = svgEl.querySelectorAll('text.messageText');
    let stepIdx = 0;
    for (const textEl of messageTexts) {
        stepIdx += 1;
        textEl.setAttribute('data-arch-seq-step', String(stepIdx));
        register(textEl, `#${stepIdx}`, cleanLabel(textEl.textContent));
    }
    return index;
}
function normalizeStepToken(token) {
    const m = /^(?:#|step:?)\s*(\d+)$/i.exec(token.trim());
    return m !== null ? `#${m[1]}` : null;
}
/**
 * Expand sequence step range tokens like `#1-#9`, `#1..#9`, `#1~#9`, `step:1-9`
 * into individual `#N` tokens while leaving non-range targets intact.
 */
export function expandTargetTokens(rawTargets) {
    const expanded = [];
    const seen = new Set();
    const pushUnique = (tok) => {
        if (tok.length > 0 && !seen.has(tok)) {
            seen.add(tok);
            expanded.push(tok);
        }
    };
    for (const raw of rawTargets) {
        const clean = raw.trim().replace(/^@+/, '');
        if (clean.length === 0)
            continue;
        const range = /^(?:#|step:?)\s*(\d+)\s*(?:-|\.\.|~)\s*#?(\d+)$/i.exec(clean);
        if (range !== null) {
            const a = Number(range[1]);
            const b = Number(range[2]);
            if (Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0) {
                const start = Math.min(a, b);
                const end = Math.min(Math.max(a, b), start + 199);
                for (let step = start; step <= end; step += 1) {
                    pushUnique(`#${step}`);
                }
                continue;
            }
        }
        pushUnique(clean);
    }
    return expanded;
}
/**
 * Resolve one target token to an SVG element.
 * Supports exact node ID, case-insensitive ID, sequence step (`#3`), and unambiguous label match.
 */
export function resolveTargetElement(svgEl, targetIndex, rawToken) {
    const token = rawToken.trim().replace(/^@+/, '');
    if (token.length === 0 || token.toLowerCase() === 'diagram')
        return null;
    const exact = targetIndex.get(token);
    if (exact !== undefined)
        return exact;
    const stepToken = normalizeStepToken(token);
    if (stepToken !== null) {
        const stepEl = targetIndex.get(stepToken);
        if (stepEl !== undefined)
            return stepEl;
    }
    const lower = token.toLowerCase();
    for (const [id, el] of targetIndex) {
        if (id.toLowerCase() === lower)
            return el;
    }
    // Fallback: match against node display label if an LLM wrote the visible label instead of ID.
    if (lower.length >= 2) {
        let best = null;
        let bestLen = Infinity;
        const stamped = svgEl.querySelectorAll('[data-arch-node-label]');
        for (const el of stamped) {
            const label = (el.getAttribute('data-arch-node-label') ?? '').toLowerCase();
            if (label === lower)
                return el;
            if (label.includes(lower) && label.length < bestLen) {
                best = el;
                bestLen = label.length;
            }
        }
        return best;
    }
    return null;
}
/**
 * Compute an SVG element's bounding box in the root `<svg>` user-space coordinates.
 */
function getElementSvgBox(svgEl, el) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0)
        return null;
    const ctm = svgEl.getScreenCTM();
    if (ctm !== null) {
        try {
            const inv = ctm.inverse();
            const pt = svgEl.createSVGPoint();
            pt.x = rect.left;
            pt.y = rect.top;
            const tl = pt.matrixTransform(inv);
            pt.x = rect.right;
            pt.y = rect.bottom;
            const br = pt.matrixTransform(inv);
            const x = Math.min(tl.x, br.x);
            const y = Math.min(tl.y, br.y);
            const width = Math.abs(br.x - tl.x);
            const height = Math.abs(br.y - tl.y);
            if (Number.isFinite(x) && Number.isFinite(y) && width > 0 && height > 0) {
                return { x, y, width, height };
            }
        }
        catch {
            // Fall through to getBBox fallback.
        }
    }
    if (typeof el.getBBox === 'function') {
        try {
            const bbox = el.getBBox();
            if (bbox.width > 0 || bbox.height > 0) {
                return { x: bbox.x, y: bbox.y, width: bbox.width, height: bbox.height };
            }
        }
        catch {
            // Ignore detached SVG element.
        }
    }
    return null;
}
function isSequenceParticipantEl(el) {
    return (el.getAttribute('data-et') === 'participant'
        || el.classList.contains('actor-top')
        || el.querySelector('rect.actor-top, .actor-man') !== null);
}
/**
 * Resolve the visual SVG box for a target element.
 * For sequence message steps (`#N`), merges the message text label box with its
 * paired horizontal message arrow line (`messageLine0` / `messageLine1`) so step
 * highlights and `#1-#9` ranges span the full interaction width cleanly.
 */
function getTargetVisualBox(svgEl, el, messageLines) {
    const baseBox = getElementSvgBox(svgEl, el);
    const stepAttr = el.getAttribute('data-arch-seq-step');
    if (stepAttr !== null) {
        const idx = Number(stepAttr) - 1;
        const lineEl = Number.isInteger(idx) && idx >= 0 && idx < messageLines.length ? messageLines[idx] : undefined;
        if (lineEl !== undefined) {
            const lineBox = getElementSvgBox(svgEl, lineEl);
            if (baseBox !== null && lineBox !== null) {
                return unionBoxes([baseBox, lineBox]);
            }
            if (lineBox !== null)
                return lineBox;
        }
    }
    return baseBox;
}
function unionBoxes(boxes) {
    if (boxes.length === 0)
        return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const b of boxes) {
        if (b.x < minX)
            minX = b.x;
        if (b.y < minY)
            minY = b.y;
        if (b.x + b.width > maxX)
            maxX = b.x + b.width;
        if (b.y + b.height > maxY)
            maxY = b.y + b.height;
    }
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}
function svgCreate(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
        el.setAttribute(k, String(v));
    }
    return el;
}
/**
 * Render non-destructive SVG overlays on top of a Mermaid SVG:
 * - Bottom-right: clickable drill-down `↗` badges on every navigable node
 * - Top-left: Git diff node highlights (`+` added emerald, `~` modified amber with hover before→after)
 * - Top-right: collaboration annotation pins (`①` or `①·N` with reply count) & multi-node dashed frames
 * - Live blue selection preview in Annotate Mode
 */
export function renderSvgAnnotationOverlays(svgEl, targetIndex, options) {
    const prev = svgEl.querySelector('g[data-arch-overlay="true"]');
    if (prev !== null)
        prev.remove();
    const clickableNodes = Array.from(svgEl.querySelectorAll('a[data-arch-clickable="true"]'));
    const messageLines = Array.from(svgEl.querySelectorAll('line.messageLine0, line.messageLine1, path.messageLine0, path.messageLine1'));
    const visible = options.annotations.filter(a => options.showResolved || a.status === 'open');
    // Only paint node-level `+`/`~` badges on `modified` diagrams; brand-new (`added`) files
    // already display the green `A` badge in the tree & toolbar so painting `+` on every node is noise.
    const diffNodes = options.showDiff !== false && options.diff?.fileStatus === 'modified'
        ? options.diff.nodes
        : [];
    if (visible.length === 0
        && options.selectedTargets.length === 0
        && (options.selectionTargets?.length ?? 0) === 0
        && options.wholeDiagramSelected !== true
        && clickableNodes.length === 0
        && diffNodes.length === 0) {
        return;
    }
    svgEl.style.overflow = 'visible';
    const overlay = svgCreate('g', {
        'data-arch-overlay': 'true',
        style: 'pointer-events: none;',
    });
    // 0. Bottom-right `↗` badge on clickable drill-down nodes.
    if (clickableNodes.length > 0) {
        const linkGroup = svgCreate('g', {
            'data-arch-link-badges': 'true',
            opacity: options.annotateMode ? 0.35 : 0.96,
        });
        for (const el of clickableNodes) {
            const box = getElementSvgBox(svgEl, el);
            if (box === null || box.width < 20 || box.height < 16)
                continue;
            const badgeSize = 15;
            const bx = box.x + box.width - badgeSize + 4;
            const by = box.y + box.height - badgeSize + 4;
            const href = el.getAttribute('data-arch-href') ?? el.getAttribute('href') ?? el.getAttribute('xlink:href') ?? '';
            const hit = svgCreate('g', {
                'data-arch-link-hit': 'true',
                'data-arch-link-href': href,
                style: 'pointer-events: all; cursor: pointer;',
            });
            hit.appendChild(svgCreate('rect', {
                x: bx,
                y: by,
                width: badgeSize,
                height: badgeSize,
                rx: 4,
                ry: 4,
                fill: '#2563eb',
                stroke: '#ffffff',
                'stroke-width': 1.2,
            }));
            const arrow = svgCreate('text', {
                x: bx + badgeSize / 2,
                y: by + 11.2,
                'text-anchor': 'middle',
                fill: '#ffffff',
                'font-size': 10.5,
                'font-weight': 700,
                'font-family': 'system-ui, -apple-system, sans-serif',
            });
            arrow.textContent = '↗';
            hit.appendChild(arrow);
            linkGroup.appendChild(hit);
        }
        overlay.appendChild(linkGroup);
    }
    // 1. Top-left Git diff badges & subtle halos (`+` added emerald / `~` modified amber).
    if (diffNodes.length > 0) {
        const diffGroup = svgCreate('g', { 'data-arch-diff-layer': 'true' });
        const addedLabel = options.diffLabels?.added ?? 'Added';
        const modifiedLabel = options.diffLabels?.modified ?? 'Modified';
        for (const nodeDiff of diffNodes) {
            const el = resolveTargetElement(svgEl, targetIndex, nodeDiff.id);
            if (el === null)
                continue;
            const box = getTargetVisualBox(svgEl, el, messageLines);
            if (box === null)
                continue;
            const isAdded = nodeDiff.status === 'added';
            const stroke = isAdded ? '#10b981' : '#f59e0b';
            const fill = isAdded ? 'rgba(16, 185, 129, 0.08)' : 'rgba(245, 158, 11, 0.08)';
            const badgeBg = isAdded ? '#059669' : '#d97706';
            diffGroup.appendChild(svgCreate('rect', {
                x: box.x - 3,
                y: box.y - 3,
                width: box.width + 6,
                height: box.height + 6,
                rx: 7,
                ry: 7,
                fill,
                stroke,
                'stroke-width': 1.8,
                ...(isAdded ? { 'stroke-dasharray': '5 3' } : {}),
            }));
            // Top-left compact badge (`+` or `~`) with hover before → after tooltip.
            const badgeW = 16;
            const badgeH = 16;
            const bx = box.x - 7;
            const by = box.y - 7;
            const badge = svgCreate('g', {
                'data-arch-diff-node': nodeDiff.id,
                style: 'pointer-events: auto; cursor: help;',
            });
            const tip = document.createElementNS(SVG_NS, 'title');
            if (isAdded) {
                tip.textContent = `${addedLabel}: ${nodeDiff.afterLabel ?? nodeDiff.id}`;
            }
            else if (nodeDiff.beforeLabel !== undefined
                && nodeDiff.afterLabel !== undefined
                && nodeDiff.beforeLabel !== nodeDiff.afterLabel) {
                tip.textContent = `${modifiedLabel}: ${nodeDiff.beforeLabel} → ${nodeDiff.afterLabel}`;
            }
            else {
                tip.textContent = `${modifiedLabel}: ${nodeDiff.id}`;
            }
            badge.appendChild(tip);
            badge.appendChild(svgCreate('rect', {
                x: bx,
                y: by,
                width: badgeW,
                height: badgeH,
                rx: 5,
                ry: 5,
                fill: badgeBg,
                stroke: '#ffffff',
                'stroke-width': 1.3,
            }));
            const glyph = svgCreate('text', {
                x: bx + badgeW / 2,
                y: by + 11.8,
                'text-anchor': 'middle',
                fill: '#ffffff',
                'font-size': 11.5,
                'font-weight': 800,
                'font-family': 'ui-monospace, SFMono-Regular, Menlo, monospace',
            });
            glyph.textContent = isAdded ? '+' : '~';
            badge.appendChild(glyph);
            diffGroup.appendChild(badge);
        }
        overlay.appendChild(diffGroup);
    }
    // 2. Top-right collaboration & review annotation pins + multi-node dashed frames.
    const pinCountByKey = new Map();
    visible.forEach((ann, idx) => {
        const seqNum = idx + 1;
        const isResolved = ann.status === 'resolved';
        const isActive = options.activeAnnotationId === ann.id;
        const palette = kindPalette(ann.kind);
        const opacity = isResolved ? 0.42 : 1;
        const replyCount = ann.replies.length;
        const expandedTokens = expandTargetTokens(ann.targets);
        const resolvedItems = [];
        for (const token of expandedTokens) {
            if (token.toLowerCase() === 'diagram')
                continue;
            const el = resolveTargetElement(svgEl, targetIndex, token);
            if (el === null)
                continue;
            const box = getTargetVisualBox(svgEl, el, messageLines);
            if (box !== null) {
                resolvedItems.push({
                    token,
                    el,
                    box,
                    isStep: el.hasAttribute('data-arch-seq-step'),
                    isParticipant: isSequenceParticipantEl(el),
                });
            }
        }
        if (resolvedItems.length === 0)
            return;
        const group = svgCreate('g', {
            'data-arch-overlay-item': ann.id,
            opacity,
        });
        const replySummary = replyCount > 0 ? ` (+${replyCount})` : '';
        const tooltipText = `#${seqNum} [${options.kindLabels[ann.kind]} · ${ann.author}]${replySummary} ${ann.message}`;
        if (resolvedItems.length === 1) {
            const { token, box } = resolvedItems[0];
            const pad = isActive ? 6 : 4;
            const halo = svgCreate('rect', {
                x: box.x - pad,
                y: box.y - pad,
                width: box.width + pad * 2,
                height: box.height + pad * 2,
                rx: 8,
                ry: 8,
                fill: palette.fill,
                stroke: palette.stroke,
                'stroke-width': isActive ? 3 : 2,
                ...(isResolved ? { 'stroke-dasharray': '4 3' } : {}),
            });
            group.appendChild(halo);
            const pinOffsetIndex = pinCountByKey.get(token) ?? 0;
            pinCountByKey.set(token, pinOffsetIndex + 1);
            const pinText = replyCount > 0 ? `${seqNum}·${replyCount}` : String(seqNum);
            const pillW = replyCount > 0 ? Math.max(30, pinText.length * 7 + 12) : (isActive ? 23 : 20);
            const pillH = isActive ? 22 : 20;
            const px = box.x + box.width + pad - pillW / 2 - pinOffsetIndex * (pillW + 4);
            const py = box.y - pad - pillH / 2 + 2;
            const pin = svgCreate('g', {
                'data-arch-annotation-id': ann.id,
                style: 'pointer-events: auto; cursor: pointer;',
            });
            const titleEl = document.createElementNS(SVG_NS, 'title');
            titleEl.textContent = tooltipText;
            pin.appendChild(titleEl);
            pin.appendChild(svgCreate('rect', {
                x: px,
                y: py,
                width: pillW,
                height: pillH,
                rx: pillH / 2,
                ry: pillH / 2,
                fill: palette.badgeBg,
                stroke: '#ffffff',
                'stroke-width': 1.8,
            }));
            const label = svgCreate('text', {
                x: px + pillW / 2,
                y: py + pillH / 2 + 3.8,
                'text-anchor': 'middle',
                fill: '#ffffff',
                'font-size': 10.5,
                'font-weight': 700,
                'font-family': 'system-ui, -apple-system, sans-serif',
            });
            label.textContent = pinText;
            pin.appendChild(label);
            group.appendChild(pin);
        }
        else {
            const allSteps = resolvedItems.every(item => item.isStep);
            const allParticipants = resolvedItems.every(item => item.isParticipant);
            // For sequence step ranges (`#1-#9`), render one clean continuous horizontal section band
            // without cluttering every arrow with individual inner boxes.
            if (!allSteps) {
                const innerPad = allParticipants ? 2 : 3;
                for (const { box } of resolvedItems) {
                    group.appendChild(svgCreate('rect', {
                        x: box.x - innerPad,
                        y: box.y - innerPad,
                        width: box.width + innerPad * 2,
                        height: box.height + innerPad * 2,
                        rx: 6,
                        ry: 6,
                        fill: palette.fill,
                        stroke: palette.stroke,
                        'stroke-width': 1.5,
                        'stroke-opacity': 0.78,
                    }));
                }
            }
            const union = unionBoxes(resolvedItems.map(r => r.box));
            if (union !== null) {
                const padX = allSteps ? 14 : (allParticipants ? 7 : 14);
                const padY = allSteps ? 10 : (allParticipants ? 5 : 14);
                const fx = union.x - padX;
                const fy = union.y - padY;
                const fw = union.width + padX * 2;
                const fh = union.height + padY * 2;
                group.appendChild(svgCreate('rect', {
                    x: fx,
                    y: fy,
                    width: fw,
                    height: fh,
                    rx: allParticipants ? 9 : 12,
                    ry: allParticipants ? 9 : 12,
                    fill: palette.fill,
                    'fill-opacity': isActive ? 0.52 : (allSteps ? 0.36 : 0.28),
                    stroke: palette.stroke,
                    'stroke-width': isActive ? 2.8 : 2,
                    'stroke-dasharray': '7 4',
                }));
                const pillText = `#${seqNum} ${options.kindLabels[ann.kind]}${replyCount > 0 ? ` · ${replyCount}` : ''}`;
                const approxW = Math.max(60, pillText.length * 10 + 18);
                const pillH = 22;
                const pillX = fx + 8;
                // Place pill cleanly above participant header frames so it never obscures the actor icon/label.
                const pillY = allParticipants ? fy - pillH - 4 : fy - pillH / 2;
                const pill = svgCreate('g', {
                    'data-arch-annotation-id': ann.id,
                    style: 'pointer-events: auto; cursor: pointer;',
                });
                const titleEl = document.createElementNS(SVG_NS, 'title');
                titleEl.textContent = tooltipText;
                pill.appendChild(titleEl);
                pill.appendChild(svgCreate('rect', {
                    x: pillX,
                    y: pillY,
                    width: approxW,
                    height: pillH,
                    rx: 11,
                    ry: 11,
                    fill: palette.badgeBg,
                    stroke: '#ffffff',
                    'stroke-width': 1.5,
                }));
                const txt = svgCreate('text', {
                    x: pillX + approxW / 2,
                    y: pillY + 14.5,
                    'text-anchor': 'middle',
                    fill: '#ffffff',
                    'font-size': 11,
                    'font-weight': 700,
                    'font-family': 'system-ui, -apple-system, sans-serif',
                });
                txt.textContent = pillText;
                pill.appendChild(txt);
                group.appendChild(pill);
            }
        }
        overlay.appendChild(group);
    });
    // 3. Live selection preview in Annotate Mode.
    const selectionBoxes = [];
    for (const token of expandTargetTokens(options.selectedTargets)) {
        if (token.toLowerCase() === 'diagram')
            continue;
        const el = resolveTargetElement(svgEl, targetIndex, token);
        if (el === null)
            continue;
        const box = getTargetVisualBox(svgEl, el, messageLines);
        if (box !== null)
            selectionBoxes.push(box);
    }
    if (selectionBoxes.length > 0) {
        const selGroup = svgCreate('g', { 'data-arch-selection-preview': 'true' });
        for (const box of selectionBoxes) {
            selGroup.appendChild(svgCreate('rect', {
                x: box.x - 5,
                y: box.y - 5,
                width: box.width + 10,
                height: box.height + 10,
                rx: 8,
                ry: 8,
                fill: 'rgba(37, 99, 235, 0.14)',
                stroke: '#2563eb',
                'stroke-width': 2.5,
            }));
        }
        if (selectionBoxes.length >= 2) {
            const union = unionBoxes(selectionBoxes);
            if (union !== null) {
                const pad = 14;
                selGroup.appendChild(svgCreate('rect', {
                    x: union.x - pad,
                    y: union.y - pad,
                    width: union.width + pad * 2,
                    height: union.height + pad * 2,
                    rx: 12,
                    ry: 12,
                    fill: 'rgba(37, 99, 235, 0.06)',
                    stroke: '#2563eb',
                    'stroke-width': 2,
                    'stroke-dasharray': '6 4',
                }));
            }
        }
        overlay.appendChild(selGroup);
    }
    // 4. Explicit cross-diagram selection context (independent of annotation targets).
    const contextBoxes = [];
    for (const token of options.selectionTargets ?? []) {
        const el = resolveTargetElement(svgEl, targetIndex, token);
        if (el === null)
            continue;
        const box = getTargetVisualBox(svgEl, el, messageLines);
        if (box !== null)
            contextBoxes.push(box);
    }
    if (contextBoxes.length > 0) {
        const contextGroup = svgCreate('g', { 'data-arch-context-selection': 'true' });
        for (const box of contextBoxes) {
            contextGroup.appendChild(svgCreate('rect', {
                x: box.x - 6,
                y: box.y - 6,
                width: box.width + 12,
                height: box.height + 12,
                rx: 8,
                ry: 8,
                fill: 'rgba(16, 185, 129, 0.14)',
                stroke: '#10b981',
                'stroke-width': 2.5,
            }));
        }
        overlay.appendChild(contextGroup);
    }
    if (options.wholeDiagramSelected === true) {
        const vb = svgEl.viewBox?.baseVal;
        const box = vb && vb.width > 0 && vb.height > 0
            ? { x: vb.x, y: vb.y, width: vb.width, height: vb.height }
            : null;
        if (box !== null) {
            const wholeGroup = svgCreate('g', { 'data-arch-context-whole': 'true' });
            wholeGroup.appendChild(svgCreate('rect', {
                x: box.x + 2,
                y: box.y + 2,
                width: Math.max(box.width - 4, 1),
                height: Math.max(box.height - 4, 1),
                rx: 10,
                ry: 10,
                fill: 'rgba(16, 185, 129, 0.04)',
                stroke: '#10b981',
                'stroke-width': 2,
                'stroke-dasharray': '7 4',
            }));
            overlay.appendChild(wholeGroup);
        }
    }
    svgEl.appendChild(overlay);
}
/**
 * Compute stage-viewport-relative coordinates to anchor a floating thread popover card
 * neatly beside the target node(s) without clipping out of view.
 */
export function computeAnnotationPopoverAnchor(stageEl, svgEl, targetIndex, annotation, cardWidth = 310, cardHeight = 220) {
    const stageRect = stageEl.getBoundingClientRect();
    const rects = [];
    for (const token of expandTargetTokens(annotation.targets)) {
        const el = resolveTargetElement(svgEl, targetIndex, token);
        if (el === null)
            continue;
        const r = el.getBoundingClientRect();
        if (r.width > 0 || r.height > 0)
            rects.push(r);
    }
    const maxLeft = Math.max(12, stageEl.clientWidth - cardWidth - 12);
    const maxTop = Math.max(12, stageEl.clientHeight - cardHeight - 12);
    if (rects.length === 0) {
        return { left: Math.min(20, maxLeft), top: 16 };
    }
    const maxRight = Math.max(...rects.map(r => r.right)) - stageRect.left;
    const minLeft = Math.min(...rects.map(r => r.left)) - stageRect.left;
    const minTop = Math.min(...rects.map(r => r.top)) - stageRect.top;
    // Prefer placing to the right of the node; fallback to left if right overflows.
    let left = maxRight + 14;
    if (left + cardWidth > stageEl.clientWidth - 12) {
        left = minLeft - cardWidth - 14;
    }
    left = Math.max(12, Math.min(maxLeft, left));
    const top = Math.max(12, Math.min(maxTop, minTop - 8));
    return { left: Math.round(left), top: Math.round(top) };
}
/**
 * Smoothly scroll the diagram stage viewport to center the target element(s) of an annotation.
 */
export function scrollStageToAnnotation(stageEl, svgEl, targetIndex, annotation) {
    const rects = [];
    for (const token of expandTargetTokens(annotation.targets)) {
        const el = resolveTargetElement(svgEl, targetIndex, token);
        if (el === null)
            continue;
        const r = el.getBoundingClientRect();
        if (r.width > 0 || r.height > 0)
            rects.push(r);
    }
    if (rects.length === 0)
        return;
    const minLeft = Math.min(...rects.map(r => r.left));
    const maxRight = Math.max(...rects.map(r => r.right));
    const minTop = Math.min(...rects.map(r => r.top));
    const maxBottom = Math.max(...rects.map(r => r.bottom));
    const stageRect = stageEl.getBoundingClientRect();
    const centerX = (minLeft + maxRight) / 2 - stageRect.left + stageEl.scrollLeft;
    const centerY = (minTop + maxBottom) / 2 - stageRect.top + stageEl.scrollTop;
    stageEl.scrollTo({
        left: Math.max(0, centerX - stageEl.clientWidth / 2),
        top: Math.max(0, centerY - stageEl.clientHeight / 2),
        behavior: 'smooth',
    });
}

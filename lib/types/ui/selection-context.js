/**
 * `DiagramSelection`: explicit cross-diagram selection context shared by the
 * board stage and companion chat dock. Items are not persisted and are never
 * derived from the currently visible diagram.
 * @module dsh-harness-arch-model-bundle/ui/selection-context
 */
export const MAX_SELECTION_ITEMS = 12;
export function diagramSelectionKey(diagramPath) {
    return `diagram:${diagramPath}`;
}
export function nodeSelectionKey(diagramPath, nodeId) {
    return `node:${diagramPath}:${nodeId}`;
}
export function selectionItemKey(item) {
    return item.kind === 'node'
        ? nodeSelectionKey(item.diagramPath, item.nodeId)
        : diagramSelectionKey(item.diagramPath);
}
export function groupSelectionItems(items) {
    const groups = new Map();
    for (const item of items) {
        let group = groups.get(item.diagramPath);
        if (group === undefined) {
            group = { diagramPath: item.diagramPath, nodes: [], whole: false };
            groups.set(item.diagramPath, group);
        }
        if (item.kind === 'node') {
            if (!group.nodes.includes(item.nodeId))
                group.nodes.push(item.nodeId);
        }
        else {
            group.whole = true;
        }
    }
    return Array.from(groups.values()).map(group => ({
        diagramPath: group.diagramPath,
        nodes: group.nodes,
        whole: group.whole,
    }));
}
export function selectionTargetsForDiagram(items, diagramPath) {
    if (diagramPath === null)
        return [];
    return items
        .filter((item) => item.kind === 'node' && item.diagramPath === diagramPath)
        .map(item => item.nodeId);
}
export function isWholeDiagramSelected(items, diagramPath) {
    if (diagramPath === null)
        return false;
    return items.some(item => item.kind === 'diagram' && item.diagramPath === diagramPath);
}
/**
 * React-compatible observable selection store. Item identity is stable:
 * nodes are unique by (diagramPath, nodeId), whole diagrams by diagramPath.
 */
export class DiagramSelection {
    items = [];
    listeners = new Set();
    subscribe = (listener) => {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    };
    getSnapshot = () => this.items;
    setItems(next) {
        this.items = next;
        for (const listener of Array.from(this.listeners))
            listener();
    }
    toggle(item) {
        const key = selectionItemKey(item);
        const index = this.items.findIndex(existing => selectionItemKey(existing) === key);
        if (index >= 0) {
            const next = [...this.items.slice(0, index), ...this.items.slice(index + 1)];
            this.setItems(next);
            return { items: next, limited: false, changed: true };
        }
        if (this.items.length >= MAX_SELECTION_ITEMS) {
            return { items: this.items, limited: true, changed: false };
        }
        const next = [...this.items, item];
        this.setItems(next);
        return { items: next, limited: false, changed: true };
    }
    toggleNode(diagramPath, nodeId) {
        if (diagramPath.length === 0 || nodeId.length === 0) {
            return { items: this.items, limited: false, changed: false };
        }
        return this.toggle({ kind: 'node', diagramPath, nodeId });
    }
    toggleWholeDiagram(diagramPath) {
        if (diagramPath.length === 0) {
            return { items: this.items, limited: false, changed: false };
        }
        return this.toggle({ kind: 'diagram', diagramPath });
    }
    remove(key) {
        const index = this.items.findIndex(item => selectionItemKey(item) === key);
        if (index < 0)
            return { items: this.items, limited: false, changed: false };
        const next = [...this.items.slice(0, index), ...this.items.slice(index + 1)];
        this.setItems(next);
        return { items: next, limited: false, changed: true };
    }
    clear() {
        if (this.items.length === 0)
            return { items: this.items, limited: false, changed: false };
        this.setItems([]);
        return { items: [], limited: false, changed: true };
    }
    grouped() {
        return groupSelectionItems(this.items);
    }
}

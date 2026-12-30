/**
 * `DiagramSelection`: explicit cross-diagram selection context shared by the
 * board stage and companion chat dock. Items are not persisted and are never
 * derived from the currently visible diagram.
 * @module dsh-harness-arch-model-bundle/ui/selection-context
 */
export declare const MAX_SELECTION_ITEMS = 12;
export interface NodeSelectionItem {
    readonly kind: 'node';
    readonly diagramPath: string;
    readonly nodeId: string;
}
export interface WholeDiagramSelectionItem {
    readonly kind: 'diagram';
    readonly diagramPath: string;
}
export type DiagramSelectionItem = NodeSelectionItem | WholeDiagramSelectionItem;
export interface SelectionGroup {
    readonly diagramPath: string;
    readonly nodes: readonly string[];
    readonly whole: boolean;
}
export interface SelectionChange {
    readonly items: readonly DiagramSelectionItem[];
    readonly limited: boolean;
    readonly changed: boolean;
}
export declare function diagramSelectionKey(diagramPath: string): string;
export declare function nodeSelectionKey(diagramPath: string, nodeId: string): string;
export declare function selectionItemKey(item: DiagramSelectionItem): string;
export declare function groupSelectionItems(items: readonly DiagramSelectionItem[]): readonly SelectionGroup[];
export declare function selectionTargetsForDiagram(items: readonly DiagramSelectionItem[], diagramPath: string | null): readonly string[];
export declare function isWholeDiagramSelected(items: readonly DiagramSelectionItem[], diagramPath: string | null): boolean;
/**
 * React-compatible observable selection store. Item identity is stable:
 * nodes are unique by (diagramPath, nodeId), whole diagrams by diagramPath.
 */
export declare class DiagramSelection {
    private items;
    private readonly listeners;
    readonly subscribe: (listener: () => void) => (() => void);
    readonly getSnapshot: () => readonly DiagramSelectionItem[];
    private setItems;
    private toggle;
    toggleNode(diagramPath: string, nodeId: string): SelectionChange;
    toggleWholeDiagram(diagramPath: string): SelectionChange;
    remove(key: string): SelectionChange;
    clear(): SelectionChange;
    grouped(): readonly SelectionGroup[];
}

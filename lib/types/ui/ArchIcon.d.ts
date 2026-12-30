/**
 * Minimal monochrome vector icons for the architecture board, toolbar, and
 * companion chat dock (1.65px rounded stroke, inherits `currentColor`).
 * @module dsh-harness-arch-model-bundle/ui/ArchIcon
 */
import type { ReactNode } from 'react';
interface IconProps {
    readonly size?: number;
    readonly className?: string;
}
export declare function ArchDiagramIcon({ size, className }: IconProps): ReactNode;
export declare function EvolveBranchIcon({ size, className }: IconProps): ReactNode;
export declare function ChatPanelIcon({ size, className }: IconProps): ReactNode;
export declare function MicIcon({ size, className }: IconProps): ReactNode;
export declare function StopSquareIcon({ size, className }: IconProps): ReactNode;
export declare function VoiceStopIcon({ size, className }: IconProps): ReactNode;
export declare function ImagePlusIcon({ size, className }: IconProps): ReactNode;
export declare function SendArrowIcon({ size, className }: IconProps): ReactNode;
export declare function SlidersIcon({ size, className }: IconProps): ReactNode;
export declare function FileTargetIcon({ size, className }: IconProps): ReactNode;
export declare function CheckSmallIcon({ size, className }: IconProps): ReactNode;
export declare function CloseSmallIcon({ size, className }: IconProps): ReactNode;
export declare function TerminalSmallIcon({ size, className }: IconProps): ReactNode;
export declare function GuideArtworkArch(): ReactNode;
export {};

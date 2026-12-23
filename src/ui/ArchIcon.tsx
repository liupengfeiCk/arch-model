/**
 * Minimal monochrome vector icons for the architecture board, toolbar, and
 * companion chat dock (1.65px rounded stroke, inherits `currentColor`).
 * @module dsh-harness-arch-model-bundle/ui/ArchIcon
 */

import type { ReactNode } from 'react'

interface IconProps {
  readonly size?: number
  readonly className?: string
}

export function ArchDiagramIcon({ size = 16, className }: IconProps): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="8.5" y="2.5" width="7" height="4.5" rx="1.2" />
      <rect x="2.5" y="16.5" width="6.5" height="4.5" rx="1.2" />
      <rect x="15" y="16.5" width="6.5" height="4.5" rx="1.2" />
      <path d="M12 7v4.5M5.75 16.5v-2.25a1.5 1.5 0 0 1 1.5-1.5h9.5a1.5 1.5 0 0 1 1.5 1.5v2.25" />
    </svg>
  )
}

export function EvolveBranchIcon({ size = 13, className }: IconProps): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="4.5" cy="3.5" r="1.75" />
      <circle cx="4.5" cy="12.5" r="1.75" />
      <circle cx="11.5" cy="6.5" r="1.75" />
      <path d="M4.5 5.25v5.5M4.5 9.5c0-1.6 1.2-2.2 3-2.5l2.25-.4" />
    </svg>
  )
}

export function ChatPanelIcon({ size = 13, className }: IconProps): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M2.5 3.75A1.75 1.75 0 0 1 4.25 2h7.5A1.75 1.75 0 0 1 13.5 3.75v6A1.75 1.75 0 0 1 11.75 11.5H6.4L3.5 13.8V11.5h-.25A.75.75 0 0 1 2.5 10.75v-7Z" />
      <path d="M5.5 5.75h5M5.5 8.25h3.2" />
    </svg>
  )
}

export function MicIcon({ size = 13, className }: IconProps): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="5.75" y="1.75" width="4.5" height="7.5" rx="2.25" />
      <path d="M3.25 7.5a4.75 4.75 0 0 0 9.5 0M8 12.25v2M5.75 14.25h4.5" />
    </svg>
  )
}

export function StopSquareIcon({ size = 12, className }: IconProps): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <rect x="3.5" y="3.5" width="9" height="9" rx="1.75" />
    </svg>
  )
}

export function SendArrowIcon({ size = 13, className }: IconProps): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M8 12.75V3.5M4.25 7 8 3.25 11.75 7" />
    </svg>
  )
}

export function SlidersIcon({ size = 12, className }: IconProps): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M2.5 4.5h7M12 4.5h1.5M2.5 11.5h2M7 11.5h6.5" />
      <circle cx="10.75" cy="4.5" r="1.4" />
      <circle cx="5.75" cy="11.5" r="1.4" />
    </svg>
  )
}

export function FileTargetIcon({ size = 12, className }: IconProps): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M4 2.25h5.25L12.5 5.5v8.25a.75.75 0 0 1-.75.75H4a.75.75 0 0 1-.75-.75V3A.75.75 0 0 1 4 2.25Z" />
      <path d="M9 2.25V5.5h3.5" />
    </svg>
  )
}

export function CheckSmallIcon({ size = 11, className }: IconProps): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M3.5 8.5 6.5 11.5 12.5 4.75" />
    </svg>
  )
}

export function CloseSmallIcon({ size = 13, className }: IconProps): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  )
}

export function TerminalSmallIcon({ size = 11, className }: IconProps): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M3 4.5 6.5 8 3 11.5M8 11.5h5" />
    </svg>
  )
}

export function GuideArtworkArch(): ReactNode {
  return (
    <svg
      width="40"
      height="40"
      viewBox="0 0 40 40"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="14" y="5" width="12" height="7" rx="2" />
      <rect x="4" y="27" width="11" height="7" rx="2" />
      <rect x="25" y="27" width="11" height="7" rx="2" />
      <path d="M20 12v7M9.5 27v-4a2 2 0 0 1 2-2h17a2 2 0 0 1 2 2v4" />
    </svg>
  )
}

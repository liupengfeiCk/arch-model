/**
 * Minimal vector icons for the right-sidebar guide card and header utility button.
 * @module dsh-harness-arch-model-bundle/ui/ArchIcon
 */

import type { ReactNode } from 'react'

export function ArchDiagramIcon({ size = 16 }: { readonly size?: number }): ReactNode {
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
      aria-hidden="true"
    >
      <rect x="8.5" y="2.5" width="7" height="4.5" rx="1.2" />
      <rect x="2.5" y="16.5" width="6.5" height="4.5" rx="1.2" />
      <rect x="15" y="16.5" width="6.5" height="4.5" rx="1.2" />
      <path d="M12 7v4.5M5.75 16.5v-2.25a1.5 1.5 0 0 1 1.5-1.5h9.5a1.5 1.5 0 0 1 1.5 1.5v2.25" />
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

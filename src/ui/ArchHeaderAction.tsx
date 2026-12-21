/**
 * One-click session header utility button that opens/reveals the `.arch/`
 * Architecture tab in the right sidebar.
 * @module dsh-harness-arch-model-bundle/ui/ArchHeaderAction
 */

import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ReactNode } from 'react'
import { ArchDiagramIcon } from './ArchIcon.tsx'
import type {} from './locales.ts'
import css from './ArchWebView.module.css'

export interface ArchHeaderActionInjected {
  readonly openArchTab: (sessionId: string) => void
}

export type ArchHeaderActionProps =
  & PropsRuntime<'conversation.session.header.utilities'>
  & PropsLocale<'archModel'>
  & InjectFace<ArchHeaderActionInjected>

export function ArchHeaderAction(props: ArchHeaderActionProps): ReactNode {
  const { sessionId, openArchTab, t } = props
  return (
    <button
      type="button"
      className={css.headerBtn}
      title={t('header.tooltip')}
      onClick={() => { openArchTab(sessionId) }}
      data-arch-model-open
    >
      <ArchDiagramIcon size={14} />
      <span>{t('header.button')}</span>
    </button>
  )
}

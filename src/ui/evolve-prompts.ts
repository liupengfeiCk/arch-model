/**
 * Pure prompt builders for steering the active chat session from the
 * Interactive Architecture Evolution Board (`ArchWebView`).
 * @module dsh-harness-arch-model-bundle/ui/evolve-prompts
 */

import type {
  ArchAnnotation,
  ArchProposalApproveResult,
  ArchProposalSummary,
} from './types.ts'

export type EvolveLever = 'localize' | 'question-edge' | 'paradigm'

const LEVER_DESCRIPTIONS: Readonly<Record<EvolveLever, string>> = {
  localize: '仅收拢边界（不动产品语义与现有需求，只压制架构偶发复杂度并深模块隔离核心本质）',
  'question-edge': '允许质询边缘需求 E_edge（可识别高代价低收益的边缘规则/历史包袱，算清架构代价账单交我裁决）',
  paradigm: '允许范式跃迁（放开手脚重塑底层真相源、状态模型或模块划分，同时标出可精炼的高代价边缘需求）',
}

function isHumanAuthor(author: string): boolean {
  const lower = author.trim().toLowerCase()
  return lower === 'human' || lower === 'user'
}

export function collectHumanAnnotations(annotations: readonly ArchAnnotation[]): readonly ArchAnnotation[] {
  return annotations.filter(
    a => a.status === 'open' && (isHumanAuthor(a.author) || a.replies.some(r => isHumanAuthor(r.author))),
  )
}

export function buildEvolveLaunchPrompt(options: {
  readonly scopes: readonly string[]
  readonly lever: EvolveLever
  readonly intuition: string
  readonly currentDiagramPath: string | null
  readonly currentHumanAnnotations: readonly ArchAnnotation[]
}): string {
  const scopeList = options.scopes.length > 0
    ? options.scopes.map(s => (s.startsWith('.arch/') ? s : `.arch/${s}`))
    : ['.arch/']

  const lines: string[] = [
    `请使用 arch-evolve Skill 对以下架构作用域执行归零架构演进：`,
    `- 作用域：${scopeList.join(', ')}`,
    `- 演进杠杆：${LEVER_DESCRIPTIONS[options.lever]}`,
  ]

  const trimmedIntuition = options.intuition.trim()
  if (trimmedIntuition.length > 0) {
    lines.push(`- 直觉焦点：${trimmedIntuition}`)
  }

  if (options.currentDiagramPath !== null && options.currentHumanAnnotations.length > 0) {
    lines.push(`- 图上人工焦点批注（.arch/${options.currentDiagramPath}）：`)
    for (const ann of options.currentHumanAnnotations) {
      const targetStr = ann.targets.join(',')
      lines.push(`  - [${ann.kind}] @${targetStr}: ${ann.message}`)
      for (const rep of ann.replies) {
        if (isHumanAuthor(rep.author)) {
          lines.push(`    - 人工回复：${rep.message}`)
        }
      }
    }
  }

  lines.push(
    `请完成源码因果取证后，将复杂度 X 光以 %% @review 标在现状图上，并将理想演进方案写入 .arch/.evolve/<proposal-id>/（含 proposal.yml）供我在右侧架构看板直接全宽切换对比；会话中仅输出极简导览并等待我拍板。`,
  )
  return lines.join('\n')
}

const VERDICT_LABEL: Readonly<Record<string, string>> = {
  keep: '保留（按 E_core 深模块封装）',
  cut: '砍掉 / 简化语义',
  discuss: '待讨论',
  pending: '暂未拍板',
}

export function buildProposalFeedbackPrompt(options: {
  readonly proposal: ArchProposalSummary
  readonly currentDiagramPath: string | null
  readonly humanAnnotations: readonly ArchAnnotation[]
}): string {
  const lines: string[] = [
    `我已在架构看板上完成了对演进方案「${options.proposal.title}」（id: ${options.proposal.id}）的批示，请据此迭代更新 .arch/.evolve/${options.proposal.id}/：`,
  ]

  if (options.proposal.edgeDecisions.length > 0) {
    lines.push('- E_edge 边缘需求裁决：')
    for (const edge of options.proposal.edgeDecisions) {
      const loc = edge.diagram.length > 0 ? ` [${edge.diagram} @${edge.targets.join(',')}]` : ''
      lines.push(`  - (${edge.id})${loc} ${edge.rule} → ${VERDICT_LABEL[edge.verdict] ?? edge.verdict}`)
    }
  }

  if (options.currentDiagramPath !== null && options.humanAnnotations.length > 0) {
    lines.push(`- 方案图上的新批注（${options.currentDiagramPath}）：`)
    for (const ann of options.humanAnnotations) {
      lines.push(`  - [${ann.kind}] @${ann.targets.join(',')}: ${ann.message}`)
      for (const rep of ann.replies) {
        if (isHumanAuthor(rep.author)) {
          lines.push(`    - 人工回复：${rep.message}`)
        }
      }
    }
  }

  lines.push('更新完成后直接在看板热刷新，并在会话中用几句话说明变动点。')
  return lines.join('\n')
}

export function buildDiagramNotesFeedbackPrompt(options: {
  readonly diagramPath: string
  readonly proposalId: string | null
  readonly humanAnnotations: readonly ArchAnnotation[]
}): string {
  const header = options.proposalId !== null
    ? `我在演进方案「${options.proposalId}」的 .arch/${options.diagramPath} 上更新了以下批注与回复，请查看并据此继续演进：`
    : `我在 .arch/${options.diagramPath} 上更新了以下图上批注与回复，请查看并处理：`

  const lines: string[] = [header]
  for (const ann of options.humanAnnotations) {
    lines.push(`- [${ann.kind}] @${ann.targets.join(',')}: ${ann.message}`)
    for (const rep of ann.replies) {
      if (isHumanAuthor(rep.author)) {
        lines.push(`  - 人工回复：${rep.message}`)
      }
    }
  }
  return lines.join('\n')
}

export function buildApproveHandoffPrompt(result: ArchProposalApproveResult): string {
  const lines: string[] = [
    `我已在架构看板批准演进方案「${result.title}」（id: ${result.proposalId}）作为本次演进目标 M*（status: approved）。`,
    `正式 .arch/（现状 M）与图上全部 %% @review 批注/回复均已原样保留，未做直接覆盖；.arch/.evolve/${result.proposalId}/ 也保留作为目标参照。`,
  ]
  const targetDiagrams = [...result.modifiedDiagrams, ...result.addedDiagrams]
  if (targetDiagrams.length > 0) {
    lines.push(`- 待演化收敛图谱（${targetDiagrams.length} 张）：${targetDiagrams.map(p => `.arch/${p}`).join(', ')}`)
  }
  if (result.deletedDiagrams.length > 0) {
    lines.push(`- 代码移除后待蒸发旧图：${result.deletedDiagrams.map(p => `.arch/${p}`).join(', ')}`)
  }
  const decided = result.edgeDecisions.filter(d => d.verdict !== 'pending')
  if (decided.length > 0) {
    lines.push('- 已拍板边缘约束（E_edge）：')
    for (const d of decided) {
      lines.push(`  - [${d.id}] ${VERDICT_LABEL[d.verdict] ?? d.verdict}：${d.rule}`)
    }
  }
  lines.push(
    '请按 arch-evolve Phase 4 + arch-modeling 执行「双图对照渐进演化」：1) 切勿预先用目标图覆盖正式 .arch/，始终保持正式 .arch/ 诚实反映当前代码；2) 结合正式 .arch/ 上的全部 %% @review 证据与 .arch/.evolve/ 中的目标 M*，按垂直切片一小步一小步重构代码并跑通测试；3) 每落完一个切片，同步推进正式 .arch/ 对应图谱，并把该切片解决的 %% @review 批注逐条标为 status=resolved（看板会实时追踪与目标 M* 的剩余差异收敛进度）；4) 全部切片收敛且阶段 2 图-码终审确认无 kind=drift / kind=accidental 后，通知我归档清空 .arch/.evolve/。',
  )
  return lines.join('\n')
}

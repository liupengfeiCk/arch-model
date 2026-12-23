/**
 * Localized copy for the `archModel` namespace (`zh` + `en`).
 * @module dsh-harness-arch-model-bundle/ui/locales
 */
export declare const zh: {
    readonly 'tab.label': "架构图";
    readonly 'guide.title': "项目架构图 (.arch)";
    readonly 'guide.description': "按目录树实时浏览与缩放当前工作区的 .arch/ Mermaid 架构图谱";
    readonly 'header.button': "架构图";
    readonly 'header.tooltip': "在右侧栏打开项目 .arch/ 架构图视图";
    readonly 'tree.title': ".arch 目录";
    readonly 'tree.toggle': "切换目录树";
    readonly 'tree.filterAll': "全部";
    readonly 'tree.filterChanged': "仅变更";
    readonly 'tree.filterProposalChanged': "仅方案变更";
    readonly 'tree.noChanged': "当前工作区相对 HEAD 暂无架构图变更。";
    readonly 'evolve.badgeModified': "演";
    readonly 'evolve.badgeModifiedTip': "本演进方案修改了此图（切回「现状 M」可原地对比原图）";
    readonly 'evolve.badgeAdded': "新";
    readonly 'evolve.badgeAddedTip': "本演进方案新增了此图";
    readonly 'tree.implBadge': "约束";
    readonly 'tree.implTooltip': "实现层（约束图谱，按需展开查看状态机/时序/契约）";
    readonly 'tree.empty.title': "当前工作区暂无架构图";
    readonly 'tree.empty.body': "工作区下尚未建立 .arch/*.mmd 图谱。你可以在对话中要求 Agent 按 arch-modeling 规范逐步建立项目架构图，文件写入后这里会自动实时刷新。";
    readonly 'viewer.noWorkspace': "当前会话尚未关联工作区目录。";
    readonly 'viewer.selectHint': "请从左侧目录树选择一张 .mmd 架构图。";
    readonly 'viewer.loading': "正在加载架构图…";
    readonly 'viewer.mode.visual': "图形";
    readonly 'viewer.mode.source': "源码";
    readonly 'viewer.mode.diff': "对比";
    readonly 'viewer.zoom.in': "放大";
    readonly 'viewer.zoom.out': "缩小";
    readonly 'viewer.zoom.reset': "重置 100%";
    readonly 'viewer.zoom.fit': "适应画布";
    readonly 'viewer.refresh': "刷新";
    readonly 'viewer.nav.back': "后退";
    readonly 'viewer.nav.forward': "前进";
    readonly 'viewer.nav.jumpTo': "点击跳转：";
    readonly 'viewer.nav.missing': "未找到目标图谱：";
    readonly 'viewer.live.on': "实时同步中";
    readonly 'viewer.live.off': "手动刷新模式";
    readonly 'viewer.error.syntaxTitle': "Mermaid 语法解析失败（已自动降级显示源码）";
    readonly 'viewer.error.readTitle': "读取架构图失败";
    readonly 'viewer.copySource': "复制源码";
    readonly 'viewer.copied': "已复制";
    readonly 'diff.toggle': "变更";
    readonly 'diff.toggleTooltip': "在图上高亮相对 Git HEAD 的新增 (+) / 修改 (~) 节点";
    readonly 'diff.fileAdded': "新增图谱";
    readonly 'diff.fileModified': "已修改";
    readonly 'diff.nodeAdded': "新增节点";
    readonly 'diff.nodeModified': "已修改节点";
    readonly 'diff.removedNodes': "已删除节点：";
    readonly 'diff.empty': "相对 HEAD 暂无架构图内容变更（批注注释行已自动过滤）。";
    readonly 'review.annotate': "批注";
    readonly 'review.annotateTooltip': "开启批注模式：点击图上节点（支持多选框出）或选择整图添加协作批注";
    readonly 'review.panel': "讨论";
    readonly 'review.panelTitle': "图上协作批注";
    readonly 'review.openCount': "未解决";
    readonly 'review.resolvedCount': "已解决";
    readonly 'review.filterOpen': "仅未解决";
    readonly 'review.filterAll': "全部";
    readonly 'review.clearResolved': "清理已解决";
    readonly 'review.empty': "当前图暂无批注。点击顶部「批注」可在节点或整图上直接标记，AI 写入的 %% @review 也会自动高亮并支持盖楼回复。";
    readonly 'review.composerHint': "点击图上节点可单选或多选框出；也可直接批注整张图";
    readonly 'review.wholeDiagram': "整张图";
    readonly 'review.placeholder': "输入设计说明、决策意见或修改建议（回车保存，AI 读图即可看到）…";
    readonly 'review.replyPlaceholder': "输入回复（回车发送，支持多轮盖楼）…";
    readonly 'review.reply': "回复";
    readonly 'review.repliesCount': "条回复";
    readonly 'review.save': "保存批注";
    readonly 'review.cancel': "退出批注";
    readonly 'review.resolve': "已解决";
    readonly 'review.reopen': "重开";
    readonly 'review.delete': "删除";
    readonly 'review.kind.proposal': "设计说明";
    readonly 'review.kind.impl': "待落码";
    readonly 'review.kind.question': "待拍板";
    readonly 'review.kind.design': "设计缺陷";
    readonly 'review.kind.commonality': "共性未抽象";
    readonly 'review.kind.accidental': "偶发/搬家";
    readonly 'review.kind.drift': "偏差/卡点";
    readonly 'review.author.human': "人工";
    readonly 'review.author.ai': "AI";
    readonly 'review.saveError': "保存批注失败：";
    readonly 'review.diagramBanner': "整图批注";
    readonly 'review.sendToChat': "发回会话";
    readonly 'review.sendToChatTooltip': "将当前图上的批注与回复汇总发回会话继续推进";
    readonly 'evolve.button': "演进";
    readonly 'evolve.buttonTooltip': "基于本质/偶发复杂度发起归零架构演进，在看板上直接切换对比理想架构";
    readonly 'evolve.drawerTitle': "发起架构演进";
    readonly 'evolve.scopeLabel': "作用域";
    readonly 'evolve.leverLabel': "演进杠杆";
    readonly 'evolve.lever.localize': "仅收拢边界";
    readonly 'evolve.lever.questionEdge': "允许质询边缘需求";
    readonly 'evolve.lever.paradigm': "允许范式跃迁";
    readonly 'evolve.intuitionPlaceholder': "写一句直觉痛点（可留空直接做全面归零体检，如：状态流转绕来绕去、概念重叠）…";
    readonly 'evolve.humanHintsCount': "已自动附带当前图上你留下的批注焦点：";
    readonly 'evolve.launch': "发起归零演进 →";
    readonly 'evolve.close': "收起";
    readonly 'evolve.sentNotice': "已发送到当前会话，AI 写盘后方案将自动亮起在上方看板。";
    readonly 'evolve.copiedNotice': "当前环境无法直接发信，演进指令已复制到剪贴板。";
    readonly 'evolve.lens.current': "现状 M";
    readonly 'evolve.approve': "批准演进";
    readonly 'evolve.approveConfirm': "锁定为演进目标（保留 .arch/ 与批注，分步演化）？";
    readonly 'evolve.approveConfirmYes': "确认批准";
    readonly 'evolve.approvedBadge': "演进中";
    readonly 'evolve.remainingDiagrams': "图待收敛";
    readonly 'evolve.convergedBadge': "已收敛";
    readonly 'evolve.archive': "归档收尾";
    readonly 'evolve.endEvolution': "结束演进";
    readonly 'evolve.endEvolutionConfirm': "尚有未收敛差异，确认清空沙盘？（.arch/ 不变）";
    readonly 'evolve.discard': "放弃草案";
    readonly 'evolve.discardConfirm': "清空演进草案？";
    readonly 'evolve.discardOne': "删此方案";
    readonly 'evolve.discardAll': "清空全部";
    readonly 'evolve.approvedNotice': "已锁定演进目标（正式 .arch/ 与全部批注均已保留），正在通知会话分步改码并同步推进图谱收敛…";
    readonly 'evolve.archivedNotice': "演进目标已归档，.arch/.evolve/ 沙箱已清空。";
    readonly 'evolve.discardedNotice': "演进草案已清空，正式 .arch/ 未受影响。";
    readonly 'evolve.actionError': "操作失败：";
    readonly 'evolve.deletedBadge': "已蒸发";
    readonly 'evolve.deletedBanner': "此冗余图在本演进目标中将被彻底蒸发（对应代码移除后同步从正式 .arch/ 删除）。";
    readonly 'evolve.unchangedBanner': "此图在本方案中无变更（透明回退显示现状 M）";
    readonly 'evolve.jumpToChanged': "查看变更图";
    readonly 'evolve.autoJumpedNotice': "当前图在本方案未改动，已切至变更图：";
    readonly 'evolve.noChangesNotice': "此候选方案没有图谱变更，已展示完整目录树。";
    readonly 'evolve.candidateInvalidNotice': "候选方案已失效，已切回正式图谱并校准当前视图。";
    readonly 'evolve.candidateClearedNotice': "候选方案已清空，已切回正式图谱并校准当前视图。";
    readonly 'evolve.strategy.localize': "边界收拢";
    readonly 'evolve.strategy.modelShift': "模型跃迁";
    readonly 'evolve.strategy.refineAndShift': "精炼 + 跃迁";
    readonly 'evolve.ledger.eliminated': "归零偶发 A_arch";
    readonly 'evolve.ledger.localized': "隔离本质 E_core";
    readonly 'evolve.ledger.newAbstractions': "净增抽象税";
    readonly 'evolve.ledger.zeroTax': "零新增抽象税";
    readonly 'evolve.ledger.edgeTitle': "待裁决边缘需求 E_edge";
    readonly 'evolve.ledger.edgeCost': "架构代价：";
    readonly 'evolve.ledger.jumpTo': "定位节点";
    readonly 'evolve.verdict.keep': "保留";
    readonly 'evolve.verdict.cut': "砍掉";
    readonly 'evolve.verdict.discuss': "聊聊";
    readonly 'evolve.sendFeedback': "将裁决与批注发回会话 →";
    readonly 'evolve.summaryEliminated': "消除 A_arch";
    readonly 'evolve.summaryLocalized': "隔离 E_core";
    readonly 'evolve.summaryEdges': "边缘裁决";
};
export declare const en: Record<keyof typeof zh, string>;
export type ArchModelLocaleKey = keyof typeof zh;
declare module '@deepseek-ai/dsh-client-ui-slots' {
    interface LocaleNamespaceMap {
        archModel: ArchModelLocaleKey;
    }
}
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
    interface LocaleNamespaceMap {
        archModel: ArchModelLocaleKey;
    }
}
declare module '@deepseek-ai/dsh-client-locale/client' {
    interface LocaleNamespaceMap {
        archModel: ArchModelLocaleKey;
    }
}
//# sourceMappingURL=locales.d.ts.map
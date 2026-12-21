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
    readonly 'tree.noChanged': "当前工作区相对 HEAD 暂无架构图变更。";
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
    readonly 'review.kind.drift': "偏差/卡点";
    readonly 'review.author.human': "人工";
    readonly 'review.author.ai': "AI";
    readonly 'review.saveError': "保存批注失败：";
    readonly 'review.diagramBanner': "整图批注";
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
---
name: arch-evolve
description: "Proactive first-principles architecture evolution and clean-sheet complexity refactoring over .arch/ diagrams and source code. Decomposes total complexity into core essential (E_core), questionable edge constraints (E_edge), and model-induced architectural accidental complexity (A_arch), projects spatial X-Ray annotations onto current .arch/ diagrams, writes switchable candidate target architectures into the ephemeral .arch/.evolve/ sandbox for instant full-canvas comparison on the Architecture Board, and hands off approved targets to arch-modeling for incremental convergence. Use when the user senses a domain or set of diagrams is overly complex, coupled, unclear, or ready for architectural evolution."
---

# First-Principles Architecture Evolution

以**本质复杂度 vs 偶发复杂度**的第一性原理分解驱动架构演进，把架构看板变成实时演进白板——会话负责对齐方向与取舍，看板负责现状复杂度 X 光、目标架构全宽原地对比、边缘需求裁决与批准目标后的渐进收敛追踪。

## 一、核心理论、分工与物理边界

软件系统的总复杂度由四个正交分量构成：

\[
C_{\text{total}} = \underbrace{E_{\text{core}}}_{\text{不可约核心本质：收进深模块隔离}} + \underbrace{E_{\text{edge}}}_{\text{高代价边缘规则：算清代价交人拍板}} + \underbrace{A_{\text{arch}}(M)}_{\text{旧模型诱发的架构偶发复杂度：换模型归零}} + \underbrace{A_{\text{code}}}_{\text{代码级噪声：交 arch-modeling 与测试压制}}
\]

- **双 Skill 分工**：`arch-evolve` 负责重塑架构模型 \(M \to M^*\)（消灭 \(A_{\text{arch}}\)、隔离 \(E_{\text{core}}\)、厘清 \(E_{\text{edge}}\)）；`arch-modeling` 负责以低熵工法表达图谱约束并执行两阶段 `kind=impl` 落码终审。
- **三条物理边界**：
  1. 推演与评审期间只读源码与正式 `.arch/*.mmd` 正文（正式图仅在末尾追加 `%% @review` X 光批注，全部候选目标写入临时沙箱 `.arch/.evolve/<proposal-id>/`）；
  2. 需求取舍权归人类：即使某条规则明显属于高代价历史包袱，也作为 `E_edge` 亮明架构代价交由人类拍板，不擅自删减；
  3. `.arch/.evolve/` 是临时演化沙箱，不纳入 Git 提交；收敛归档或弃用后彻底清空，正式 `.arch/` 始终保持纯 `.mmd` 且忠实反映当前代码。

## 二、正向架构推演方法（怎么长出干净的目标模型 \(M^*\)）

1. **归零推演，以差集照出旧模型偶发复杂度**
   - 先放下现状图谱，从该域的不可约业务目标、硬不变量与真实变化轴出发独立推演理想模型 \(M^*\)；再以结构差集 \(M \setminus M^*\) 识别那些伪装成本质、实则由旧模型或历史叠加诱发的 \(A_{\text{arch}}(M)\)。

2. **源码因果取证，精准分类**
   - 顺着结构差集钻入对应源码核实真实调用链、状态读写、并发/原子性与持久化约束，确保每一项复杂结构落入正确归属：
     - **\(A_{\text{arch}}(M)\)**：由分裂真相源、错切边界、重复协议或薄壳封装诱发的偶发复杂度 → 换模型直接归零；
     - **\(E_{\text{core}}\)**：源码证实属于核心产品能力或不可约物理/安全约束，但目前外泄污染多个调用方 → 保留语义，收进深模块隔离；
     - **\(E_{\text{edge}}\)**：确属极边缘场景或历史兼容包袱、却让整体架构付出显著复杂度税的规则（在允许质询时产出）→ 算清代价交人拍板，核心产品能力归回 \(E_{\text{core}}\)。

3. **用「信息隐藏 + 变化轴」塑形深模块**
   - **按变化轴与物理边界分界**：跨物理/网络边界或沿独立变化轴演进的正交职责保持各自独立边界；
   - **按信息隐藏收拢内部零件**：围绕同一核心真相与边界协同工作的内部机制（如根定位、路径防逃逸、底层文件读写与格式解析）隐藏在窄接口深模块后面，让对外边界图清晰纯粹；
   - **好边界的正面检验**：重构之后，外部调用方必须知晓的概念与依赖连线明显变少，模块内部高内聚、外部接口窄而稳，既不把多条正交职责硬揉成万能黑盒，也不把内部零件拆成一排对外暴露的平级碎类。

4. **用低熵约束工法表达目标图谱（严格遵循 `arch-modeling`）**
   - 架构层（`context / domain / 主干 flow`）只表达全局边界、领域本体与主干业务流向；
   - 实现层（`impl/`）通过图谱拓扑承接结构级硬不变量（状态生命周期与所有权移交用 `stateDiagram-v2`、跨边界交互用 `sequenceDiagram`、分流策略用 `flowchart`、对外窄契约用 `classDiagram`、跨边界载荷按机制归组用 `dto/schema`），配合合取守卫语义收敛与 Rule of Two 抽共性，不把代码防御补丁与产品验收清单写成节点散文或法条式类成员；
   - 仅当某张旧图所约束的底层代码机制在目标模型中真正消失（或已同构归并进保留图）时，才将其列入 `deletedDiagrams`，并同步修正全部受影响的上游 `click` 链接；
   - 衡量目标方案优劣的唯一尺度是**目标图本身的概念完整性与一眼可读性**，并在 `proposal.yml` 中如实交代每项消失的代码机制、隔离的核心约束与新增抽象的净收益。

5. **五个高阶架构校准视角**
   - 在塑形 \(M^*\) 时自然校准：**变更局部性（信息隐藏）**、**模块深度（窄接口兜住复杂实现）**、**概念正交与单一真相源（把 \(M \times N\) 拆回 \(M + N\)）**、**让错误态在模型上无法表达**、**最小无环边界与失效爆炸半径**。

## 三、标准四阶段演进工作流

### Phase 1 · 锚定作用域与还原本质
- 读取目标作用域内全部 `.arch/` 图谱（架构层与 `impl/`）；
- 将作用域内未解决的 `author=human` 批注作为最高优先级焦点线索，结合用户直觉与演进杠杆：
  - `仅收拢边界`：保持外部需求不变，专注消除 \(A_{\text{arch}}\) 并封装 \(E_{\text{core}}\)；
  - `允许质询 E_edge`（默认）：同时识别高代价边缘包袱交人拍板；
  - `允许范式跃迁`：允许重塑真相源、状态模型或核心范式。
- 提炼不可约本质问题、真实变化轴与必须守住的硬不变量。

### Phase 2 · 归零推演、源码取证与三分类
- 独立推演理想模型 \(M^*\)，与现状 `.arch/` 对照并钻入源码完成因果取证；
- 准确区分 \(A_{\text{arch}}(M)\)、\(E_{\text{core}}\) 与确属边缘包袱的 \(E_{\text{edge}}\)。

### Phase 3 · 看板双路投射与分层收敛（先齐方向与 `E_edge`，再精修 `impl/`）
1. **现状 X 光（正式 `.arch/` 末尾追加 `%% @review`，不改图正文）**：
   - `kind=accidental`（玫红）：标出 \(A_{\text{arch}}(M)\) 病灶、换模型后如何消失及源码线索；
   - `kind=design`（橙）：标出 \(E_{\text{core}}\) 外泄点或边界错切及目标归属；
   - `kind=commonality`（紫）：标出同构重复骨架；
   - `kind=question`（蓝）：标出真 `E_edge` 规则及其架构代价，供人类裁决。
2. **写入候选沙箱 `.arch/.evolve/<proposal-id>/`**：
   - 默认聚焦给出 1 个打磨充分的推荐方案；仅当存在 AI 无权替人拍板的实质性结构分叉（如改动半径取舍、不同变化轴范式分叉、砍掉某条高代价 `E_edge` 导致结构剧变）时，按需增加对照方案；
   - **分层收敛节奏**：优先确保架构层（`context / domain / 主干 flow`）、核心模块边界图与 `proposal.yml` 中的 `E_edge` 清单清晰透彻；若存在将显著改变实现形态的待定 `E_edge` 或顶层方向分叉，先请人在看板对齐架构方向并裁决 `E_edge`，再按已定边界将受影响的 `impl/` 约束图按低熵工法精修完整——避免在方向与需求边界未定前反复大面积返工 `impl/` 细图；
   - **稀疏镜像规则**：沙箱只存放本方案修改或新增的 `.mmd`（路径与正式 `.arch/` 严格对齐），未改图自动透明回退正式 `.arch/`；候选 `.mmd` 保持清爽，不复制现状图上的旧批注（可按需保留少量 `kind=proposal` 说明新边界意图）。
3. **看板为主舞台、会话简明导览**：在会话给出简明摘要（本质还原 + 核心边界取舍 + 需在看板审阅与拍板的焦点），请用户在右侧看板全宽切换对比、批注与裁决，等待人类确认。

### Phase 4 · 白板微调 → 批准锁定 → 渐进收敛 → 归档终审
- **白板微调（`status: draft`）**：根据用户发回的 `edgeDecisions` 裁决、图上批注或会话纠偏，原地更新 `.arch/.evolve/<proposal-id>/`（看板实时热刷新），直到目标图谱清澈无歧义。
- **批准演进（`draft → approved`，保留现状不覆盖）**：用户点击看板「**✓ 批准演进**」后，服务端仅将选中方案标记为 `status: approved` 并清理未选备选方案；正式 `.arch/`（现状 `M` 与全部 `%% @review` 批注）与 `.arch/.evolve/<id>/`（目标 `M*`）完整保留。
- **双图对照渐进演化（协同 `arch-modeling` 施工与终审）**：
  1. 以正式 `.arch/`（现状与全部诊断批注）为起点、`.arch/.evolve/<id>/`（目标 `M*` 与已裁决 `edgeDecisions`）为终点，按垂直切片分步重构代码并跑通测试；
  2. 每落完一个切片，同步推进正式 `.arch/` 对应图谱（代码移除后同步删除对应已蒸发旧图），并将该切片解决的 `%% @review` 标为 `status=resolved`——看板自动实时追踪剩余待收敛图数直至归零；
  3. 全部切片测试全绿、正式 `.arch/` 与目标 `M*` 差异归零，且按 `arch-modeling` 完成阶段 2 码图一致与真收敛终审后，归档清空 `.arch/.evolve/`，恢复 100% 纯 `.mmd` 且码图严格一致。

## 四、`.arch/.evolve/` 沙箱契约（看板数据真源）

每个候选方案位于 `.arch/.evolve/<kebab-case-id>/`，包含修改/新增的 `.mmd` 镜像与一份 `proposal.yml`：

```yaml
title: 推荐方案 · 单一真相源收敛
status: draft # draft（候选中）| approved（已拍板演进目标，看板点击「批准演进」自动写入）
strategy: model-shift # localize | model-shift | refine-and-shift
scope:
  - agent-team
summary: 用单一真相源与只读派生投影替换双写缓存，归零跨模块同步与清扫协议
complexity:
  eliminatedAccidental:
    - 消除双写预检与代次比对协议（flow.mmd 同步分支）
    - 消除异步孤儿清扫任务（impl/seq-sweeper.mmd 对应代码机制移除）
  localizedEssential:
    - 并发写冲突收敛进单一状态存储边界，不向外泄漏
  newAbstractions: []
edgeDecisions:
  - id: e1
    diagram: agent-team/flow.mmd
    targets: [LegacyCompatNode]
    rule: 兼容历史 v1 格式在线热切换
    cost: 额外引入两段降级分支与双份校验状态
    verdict: pending # pending | keep | cut | discuss（人在看板点选会直接写回此处）
deletedDiagrams:
  - agent-team/impl/seq-sweeper.mmd
```

- **路径镜像规则**：无论 `scope` 为单个还是多个子域，`.arch/.evolve/<proposal-id>/` 目录树以及 `proposal.yml` 中的 `edgeDecisions[].diagram` 与 `deletedDiagrams`，均保持相对 `.arch/` 根目录的完整路径（例如演进 `arch-model` 子域时写 `arch-model/impl/...`，不省略子域前缀）。
- **看板联动**：`edgeDecisions[].diagram` 与 `targets` 填相对 `.arch/` 根路径及 Mermaid 节点 ID（或时序步号 `#N` / 区间 `#1-#5`），点击即可自动跳转高亮；`deletedDiagrams` 在目录树中标记为待蒸发，待对应代码移除并在正式 `.arch/` 删除该图后自动计为已收敛。

## 五、交付前五点正向自检

1. **视觉与低熵清晰度**：每张目标 `.mmd` 是否一眼可读、语言无关、选对图种、合取守卫与复用片段已收敛、无退化为套框散文的段落节点或法条式类成员、无现状旧批注残留、无超长飞线？
2. **深模块与信息隐藏**：核心边界图是否真正减少了外部调用方需知晓的概念与连线，既把内部零件藏进了深模块，又保持跨边界与正交变化轴清晰独立？
3. **代码机制真收敛**：`eliminatedAccidental` 声称消失的每一项 \(A_{\text{arch}}\) 是否对应真实代码机制的消失，所有仍须守住的结构级硬不变量是否都在保留的 `impl/` 图中通过拓扑准确落位？
4. **源码取证与 `E_edge` 纯净度**：是否已完成源码因果取证，确保核心产品能力归回 \(E_{\text{core}}\)，放入 `edgeDecisions` 的均为确有裁决价值的边缘约束？
5. **路径与链接自洽**：全部镜像路径、`proposal.yml` 路径与受影响上游图的 `click href` 链接是否完整对齐且零断链？

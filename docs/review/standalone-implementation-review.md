# Arch Model Standalone & Coding Agent 集成实现终审报告（第 3 轮 · Sign-off）

- **审查轮次**：第 3 轮终审复查（覆盖首轮 `R-01`～`R-14`、次轮 `R2-01`～`R2-03` 全部修复及设计文档同步修订）
- **参考文档**：
  - [arch-model-standalone-codex-design.md](../arch-model-standalone-codex-design.md)（已同步修订 §6.4、§7.1、§7.5、§9.3、§10.4）
  - [acceptance.md](../acceptance.md#L73)（`C01`～`C28`、`R-01`～`R-14`、`R2-01`～`R2-03` 验收记录）
  - [cli.md](../cli.md)（CLI、看板与 Agent 使用指南）
- **独立复测基线**（Windows x64，Node `v24.15.0`，只读验证）：
  - `tsc -p tsconfig.json --noEmit`：通过（0 errors）
  - `vitest run`：14 个测试文件共 **124 项用例**（123 passed / 1 opt-in Codex 隔离握手），本轮改动的 [standard.spec.ts](../../tests/standalone/standard.spec.ts)（14 项）、[domain.spec.ts](../../tests/standalone/domain.spec.ts)（26 项）、[git.spec.ts](../../tests/standalone/git.spec.ts)（9 项）共 49 项复测全部通过
  - `examples/battle-game/battle.mjs` + `node dist/cli.js check --offline --workspace examples/battle-game --json`：战斗逻辑断言通过，7 张样例图离线校验全部通过（`coverage: "full"`、`passed: true`）
  - `playwright test`（[board.spec.ts](../../tests/e2e/board.spec.ts)）：共 **20 项浏览器 E2E 用例**（含新增 `R2-03 Git watcher before the first commit` 实测 2.9s 通过）
  - 文档链接校验：[arch-model-standalone-codex-design.md](../arch-model-standalone-codex-design.md)（71 处）、[acceptance.md](../acceptance.md)（4 处）相对路径链接全部有效（0 断链）

---

## 1. 终审结论（Sign-off）

> **审查结论：通过（Approved for Merge & Release 0.6.0）**

- 首轮 14 项（`R-01`～`R-14`）与第 2 轮 3 项（`R2-01`～`R2-03`）**共计 17 项审查问题已全部闭环核销**，当前工作区**零遗留 P0 / P1 / P2 阻断或高优先级缺陷**。
- 代码实现、单元测试、浏览器端到端测试、打包发布门禁（[build.mjs](../../scripts/build.mjs) + [smoke-package.mjs](../../scripts/smoke-package.mjs)）、[cli.md](../cli.md)、[acceptance.md](../acceptance.md) 与修订后的设计文档 [arch-model-standalone-codex-design.md](../arch-model-standalone-codex-design.md) 保持完全一致。
- 4 项明确保留的设计取舍边界清晰、均具备 fail-closed 保护与测试覆盖，已准确写入验收记录与使用文档。

---

## 2. `R2-01`～`R2-03` 专项修复与设计文档同步核验

| 编号 | 原级别 | 复审状态 | 实现、测试与文档核验结论 |
| :--- | :---: | :---: | :--- |
| **`R2-01`** | P1 | ✅ 已修复 | **实现**：[checks.ts](../../packages/core/checks.ts#L84-L99) 区分 `verdict === 'keep'` 与其余裁决状态——`keep` 严格要求图谱及全部锚点存在于目标视图 $T$；`cut` / `pending` / `discuss` 允许每个锚点在目标视图 $T$ 或方案持久化基线 $B$（`view.proposal.base.get(diagram)`）中定位。采用持久化基线 $B$ 而非实时正式图，确保实施改码/删图后直至最终归档前原裁决仍可追溯。<br>**测试与文档**：[standard.spec.ts](../../tests/standalone/standard.spec.ts#L108-L179) 覆盖裁剪节点、整图删除后走完批准/实施/归档、`keep` 缺失拦截及拼写错误/缺失图拒绝；[设计文档 §7.1](../arch-model-standalone-codex-design.md#L398)、[§7.5](../arch-model-standalone-codex-design.md#L449) 与 [cli.md](../cli.md#L139) 已同步更新。 |
| **`R2-02`** | P2 | ✅ 已修复 | **实现**：[recovery.ts](../../packages/core/recovery.ts#L44-L65) 移除宿主路径检测的全局 `/i`（区分大小写敏感的 macOS `/Users/` 与小写 REST 路由 `/users/...`）；`httpRoute` 豁免带 HTTP 方法的无扩展名多段路由（如 `GET /home/feed/latest`、`POST /private/chat/messages`，在 `?`/`#`/空白/标点处止步，继续检查查询参数与同行文本）；图谱内通过 `shortDiagramRoute` 支持消息开头及节点标签短路径（如 `Feed["/home/feed"]`）；摘要与讨论中对 `/home/` 等易与本机目录混淆的无动词短路径保持保守拦截（需写明 HTTP 方法如 `GET /home/feed`）。<br>**测试与文档**：[domain.spec.ts](../../tests/standalone/domain.spec.ts#L703-L814) 覆盖活动与归档双路径导出及 20+ 种敏感路径、扩展名文件、查询参数与凭据拦截；[设计文档 §10.4](../arch-model-standalone-codex-design.md#L847) 与 [cli.md](../cli.md#L186) 已同步说明。 |
| **`R2-03`** | P2 | ✅ 已修复 | **实现**：[git.ts](../../packages/core/git.ts#L52-L68) 在 `logs/HEAD` 尚不存在的空仓库（unborn `HEAD`）中额外返回 `--git-path refs/heads`，同时兼容主工作树与链接工作树。<br>**测试与文档**：[board.spec.ts](../../tests/e2e/board.spec.ts#L626-L635) 通过预执行 `git write-tree` 构造首次提交不改写 `.git/index` 且无 `.git/logs/HEAD` 的场景，验证聚焦看板自动从「尚无提交」刷新为「Git 变更 0」；[设计文档 §6.4](../arch-model-standalone-codex-design.md#L362)、[§9.3](../arch-model-standalone-codex-design.md#L788-L798) 退出码表与 [cli.md](../cli.md#L190-L195) 完全一致。 |

---

## 3. 首轮问题（`R-01`～`R-14`）核销总表与设计取舍记录

### 3.1 `R-01`～`R-14` 核销总表

| 编号 | 原级别 | 最终状态 | 主要验证证据 |
| :--- | :---: | :---: | :--- |
| **`R-01`** | P0 | ✅ 已修复 | [engine.ts](../../packages/core/engine.ts#L373-L385)、[plan.ts](../../packages/core/plan.ts#L185-L253)、[domain.spec.ts](../../tests/standalone/domain.spec.ts)、[strict.spec.ts](../../tests/standalone/strict.spec.ts#L184-L196)、[board.spec.ts](../../tests/e2e/board.spec.ts#L480-L499) |
| **`R-02`** | P0 | ✅ 已修复 | [server.ts](../../packages/server/server.ts#L152)、[client.ts](../../packages/cli/client.ts#L55-L78)、[main.ts](../../packages/cli/main.ts#L253-L267)、[server.spec.ts](../../tests/standalone/server.spec.ts#L17-L120) |
| **`R-03`** | P1 | ✅ 已修复 | [arch-modeling/references/method.md](../../skills/arch-modeling/references/method.md)、[arch-evolve/references/method.md](../../skills/arch-evolve/references/method.md)、[arch-review/references/method.md](../../skills/arch-review/references/method.md)、[setup.spec.ts](../../tests/standalone/setup.spec.ts#L49-L59)、[smoke-package.mjs](../../scripts/smoke-package.mjs#L56-L61) |
| **`R-04`** | P1 | ✅ 已修复 | [storage.ts](../../packages/core/storage.ts#L51-L122)、[server.spec.ts](../../tests/standalone/server.spec.ts#L122-L152)、[storage.spec.ts](../../tests/standalone/storage.spec.ts#L19-L36)（保留 Windows `Global\` 范围） |
| **`R-05`** | P1 | ✅ 已修复 | [recovery.ts](../../packages/core/recovery.ts#L44-L65)、[domain.spec.ts](../../tests/standalone/domain.spec.ts#L703-L814)（含 `R2-02` 完整收口） |
| **`R-06`** | P1 | ✅ 已修复 | [src/git-diff.ts](../../src/git-diff.ts#L270-L284)、[diagrams.ts](../../packages/core/diagrams.ts#L315-L370)、[Canvas.tsx](../../packages/web/Canvas.tsx#L33-L59)、[App.tsx](../../packages/web/App.tsx#L779)、[board.spec.ts](../../tests/e2e/board.spec.ts#L500-L524) |
| **`R-07`** | P1 | ✅ 已修复 | [git.ts](../../packages/core/git.ts#L14-L39)、[git.ts](../../packages/core/git.ts#L96-L124)、[git.ts](../../packages/core/git.ts#L168-L175)、[git.spec.ts](../../tests/standalone/git.spec.ts#L60-L111)（保留无 Git 显式 `sourceScope.exclude`） |
| **`R-08`** | P1 | ✅ 已修复 | [App.tsx](../../packages/web/App.tsx#L207-L300)、[api.ts](../../packages/web/api.ts#L16-L17)、[server.ts](../../packages/server/server.ts#L41-L57)、[git.ts](../../packages/core/git.ts#L52-L68)、[board.spec.ts](../../tests/e2e/board.spec.ts#L525-L645)（含 `R2-03` 完整收口） |
| **`R-09`** | P1 | ✅ 已修复 | [strict.ts](../../packages/core/strict.ts#L88-L126)、[Evolution.tsx](../../packages/web/Evolution.tsx#L21-L53)、[main.ts](../../packages/cli/main.ts#L392-L395)、[strict.spec.ts](../../tests/standalone/strict.spec.ts#L114-L183)、[board.spec.ts](../../tests/e2e/board.spec.ts#L646-L708) |
| **`R-10`** | P2 | ✅ 已修复 | [main.ts](../../packages/cli/main.ts#L84)、[setup.ts](../../packages/cli/setup.ts#L180-L236)、[setup.spec.ts](../../tests/standalone/setup.spec.ts#L60-L105)（保留无本机归属清单时保守不删文件） |
| **`R-11`** | P2 | ✅ 已修复 | [diagrams.ts](../../packages/core/diagrams.ts#L156-L177)、[Editors.tsx](../../packages/web/Editors.tsx#L107)、[Recovery.tsx](../../packages/web/Recovery.tsx)、[Transfers.tsx](../../packages/web/Transfers.tsx)、[board.spec.ts](../../tests/e2e/board.spec.ts#L709-L830) |
| **`R-12`** | P2 | ✅ 已修复 | [client.ts](../../packages/cli/client.ts#L80-L104)、[server.spec.ts](../../tests/standalone/server.spec.ts#L37-L68) |
| **`R-13`** | P2 | ✅ 已修复 | [main.ts](../../packages/cli/main.ts#L438-L465)、[cli.md](../cli.md#L190-L195)、[设计文档 §9.3](../arch-model-standalone-codex-design.md#L788-L798) |
| **`R-14`** | P2 | ✅ 已修复 | [pnpm-workspace.yaml](../../pnpm-workspace.yaml)、[package.json](../../package.json#L10-L21)、[build.mjs](../../scripts/build.mjs#L42-L52)、[smoke-package.mjs](../../scripts/smoke-package.mjs#L33-L42)（保留旧 DSH 资产作迁移对照且门禁阻断进入发布包） |

### 3.2 已确认的 4 项保留设计取舍

1. **Windows 保留 `Global\` 互斥量范围**：同机跨状态目录、跨会话对同一物理建模根严格单写互斥，`CreateMutexW` + `WAIT_ABANDONED` 已解决强杀死锁；在禁止 `Global\` 内核对象的受限 AppContainer/沙箱令牌下按设计 fail-closed 返回 `503 LOCK_UNAVAILABLE`（离线只读校验不受影响）。
2. **无 Git 项目沿用显式 `sourceScope.exclude` 配置**：确保严格档受控输入边界显式可审计，遇软链接返回明确的 `sourceScope.exclude` 指引并支持 `sourceScope.inputs` 显式钉住关键文件。
3. **缺少本机 `installations.json` 时保守保留已有文件**：卸载返回 `skipped: true` 与路径提示，避免在新克隆或跨状态目录环境下误删用户/团队资产。
4. **旧 DSH 资产作为迁移对照保留**：通过 `package.json` `files` 白名单、`build.mjs` 构建期依赖门禁与 `smoke-package.mjs` 解包黑名单断言确保不进入 `dist/` 与发布包。

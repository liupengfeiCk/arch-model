# Arch Model 独立化与通用 Agent（Codex 等）适配设计

| 项目 | 内容 |
| --- | --- |
| 文档状态 | 第四版设计草案。第 12 节将 R01～R42 对应到设计决策与验收场景 |
| 分析基线 | [arch-model 0.5.0，提交 9d0e0d9](https://github.com/liupengfeiCk/arch-model/tree/9d0e0d94141263cd88e260e5299cd0b0b6420a12) |
| 目标环境 | 本地 Git 工作区，优先验证 Windows，随后覆盖 macOS 和 Linux |
| 首版范围 | 架构建模、可视化看板、图上批注、架构演进，以及面向 Codex、Claude Code、Cursor 等通用 Coding Agent 的三层适配与交接 |
| 阅读约定 | “现状”指基线源码。其余接口、命令、目录、状态和验收条件均为拟议设计，不能作为当前版本的使用说明 |

**Arch Model 是独立运行的本地应用。** 用户可以单独打开浏览器看图、批注、比较和验收。能运行命令的 Coding Agent 只需 CLI 即可建模和演进。通用 `SKILL.md` 描述做法，MCP 提供结构化调用，宿主适配器按实际能力增强配置与交接。

**正式图描述已实现的架构，候选图描述拟议的变化。** 默认 `standard` 只需用户批准目标并授权、实施者按实际进度更新正式图、用户核对结果后归档。无需建批次、交测试凭据或另开复核会话。需要分开授权时选 `--lock-only`。只有 `strict` 要求分步授权、显式批次、测试证据和两阶段独立复核。

## 目录

- [1. 目标与使用流程](#1-目标与使用流程)
- [2. 基线分析与迁移边界](#2-基线分析与迁移边界)
- [3. 目标架构与工程组织](#3-目标架构与工程组织)
- [4. 工作区与本地服务](#4-工作区与本地服务)
- [5. 架构文件与批注协议](#5-架构文件与批注协议)
- [6. 可视化看板与实时更新](#6-可视化看板与实时更新)
- [7. 架构演进与人工决策](#7-架构演进与人工决策)
- [8. 通用 Agent 与 Codex 集成](#8-通用-agent-与-codex-集成)
- [9. 服务接口与命令行](#9-服务接口与命令行)
- [10. 数据保护与故障恢复](#10-数据保护与故障恢复)
- [11. 迁移计划与交付验收](#11-迁移计划与交付验收)
- [12. 审查修订对照与参考资料](#12-审查修订对照与参考资料)

## 1. 目标与使用流程

### 1.1 首版能力

| 用户目标 | 用户操作 | 系统应产生的可观察结果 |
| --- | --- | --- |
| 建立现状 | 在 Coding Agent（如 Codex）中限定业务域，要求按源码建模 | 正式图写入 `.arch/`，校验结果列出扫描范围，浏览器自动刷新 |
| 理解设计 | 从上下文图下钻到领域、流程和实现图 | 保留导航历史、缩放和选中节点，可切换图形、源码及差异视图 |
| 留下评审意见 | 选择节点或时序步骤，新增批注、回复或标记已解决 | 讨论保存在对应图中，目录汇总未解决数，重启后仍可读取 |
| 对比重构方案 | 发起演进，比较多个候选，裁决边缘需求 | 同一位置切换现状与目标，查看图谱增删改、复杂度账本和待决事项 |
| 监督实施 | 批准目标并授权，查看实施进度 | 正式图跟随实际实现更新，显示剩余差异、未解决问题及已有的测试结果 |
| 验收与恢复 | 核验并确认归档，必要时从用户归档副本恢复 | 保留可核对的证据和决策记录，清理操作与归档分开，不污染业务仓库 |

首版不提供云端托管、跨机器实时协同、自建模型推理、自动执行任意项目命令或完整的源码语义证明。可选内嵌会话适配器（优先对接 Codex App Server，预留通用本地 Agent 协议扩展）安排在 M6。语音和图片聊天不阻塞四项核心能力交付。

### 1.2 贯穿示例

用户在战斗领域图上问普通攻击和技能为何各自计算伤害。Agent 通过 CLI 读取批注，查阅两条代码路径，提出两个候选。用户裁决旧排序规则，批准“统一行动执行”。默认同时授权实施，另一个候选仍是草案。

Agent 先改普通攻击并更新正式图。看板仍显示技能路径的差异。随后 Agent 迁移技能、运行相关测试、更新正式图和引用。用户核对删除清单后，在看板确认删除废弃时序图。最后一次写入触发验收检查。差异归零、正式与目标视图通过校验、相关讨论已处理后，看板显示“待验收”。用户核对实现并确认归档。全程无需创建交接任务、登记批次或上传测试日志。

## 2. 基线分析与迁移边界

### 2.1 哪些模块可以复用

| 基线模块 | 已有能力 | 迁移处理 |
| --- | --- | --- |
| [类型](../src/types.ts)、[DTO](../src/dto)、[批注编解码](../src/annotations.ts) | 图种、批注、方案和事件协议 | 分离共享协议与 Node.js 实现，保留旧文件读取能力 |
| [文件存储](../src/store.ts)、[工作区](../src/workspace-store.ts) | 根目录发现、路径约束、读写和监听 | 保留文件实现，移除 DSH 会话、工作目录和沙箱服务查询，补充受控创建、删除及版本检查 |
| [批注台账](../src/review-ledger.ts)、[Git 差异](../src/git-diff.ts) | 批注操作、候选写时复制、节点与行差异 | 复用编解码和实体提取，替换完整文件复制、正文归一与 Git 状态识别，按第 11 节调整测试 |
| [方案叠加](../src/proposal-overlay.ts)、[方案生命周期](../src/proposal-lifecycle.ts) | 稀疏候选、裁决、批准、收敛和清理 | 引入显式覆盖清单、三方比较与分级门禁，按档位处理批准、授权和验收归档 |
| [查询](../src/view-query.ts)、[实时视图](../src/view-stream.ts) | 按候选方案投影目录树、共享监听、心跳 | 沿用视图语义，替换会话定位，补齐重连与过期响应处理 |
| [校验](../src/diagram-validation.ts)、[渲染适配器](../src/diagram-render-adapter.ts)、[Worker](../src/diagram-render-worker.ts) | 离线 Mermaid 解析和渲染，超时与取消 | 复用隔离渲染（`jsdom` 保持 CLI 包 external 运行时依赖，不打入单文件 bundle），在 Core 新增确定性的 Mermaid 静态链接提取器（与前端 [导航解析](../src/ui/nav-links.ts) 共享路径归一规则），补充候选有效视图校验与打包测试 |
| [看板组件](../src/ui)、[导航](../src/ui/nav-links.ts)、[选择上下文](../src/ui/selection-context.ts) | 目录、画布、批注浮层、方案比较、跨图选择 | 复用 React 组件和交互状态，注入独立主题、文案、请求客户端和通用任务交接能力 |

### 2.2 需要替换的宿主接口

| 原入口 | 替代设计 |
| --- | --- |
| [Cordis 注册](../cordis.patch.yml)、[插件入口](../src/index.ts)、[服务装配](../src/service.ts) | `createArchService(workspace, ports)` 显式创建服务，`dispose()` 关闭文件监听、事件流和 Worker |
| [DSH RPC](../src/wire/index.ts)、[请求边界](../src/request-boundary.ts)、[Schema](../src/wire/schema.ts) | 保留输入校验与错误映射，改为版本化 HTTP 接口，移除任意请求携带的工作区路径和 DSH 会话标识 |
| [看板入口](../src/ui/ArchWebView.tsx)、[BoardClient](../src/ui/BoardClient.ts)、[传输客户端](../src/ui/wire-client.ts) | 独立 React 页面，使用同源 Fetch 与 SSE，去除宿主插槽及会话目录选择 |
| [SessionBridge](../src/ui/SessionBridge.ts)、[演进提示词](../src/ui/evolve-prompts.ts) | 替换为通用 `AgentHandoffAdapter`，拆开批准与自动派工，生成工具无关的版本化任务包与剪贴板交接，按宿主配置可选提供 `codex://` 等深度链接 |
| [Skill 注册](../src/guide.ts)、[图谱工具](../src/diagram-check-tool.ts) | 顶层工具无关 `skills/` 遵循 Agent Skills（`SKILL.md`）开放规范，由 `arch-model setup <target>` 安装到目标宿主目录；校验器由 MCP 与 CLI 共享 |
| [伴随对话](../src/ui/AgentChatDock.tsx)、[宿主语音](../src/voice-transcribe.ts) | 从首版依赖图移除，后续按可选适配器接入 |

### 2.3 迁移前必须解决的差异

1. [服务端配置](../tsconfig.json) 和 [前端配置](../tsconfig.client.json) 继承仓库外的 TypeScript 配置。[构建入口](../tsdown.config.ts) 引用上级 DSH 工程脚本。[包清单](../package.json) 也未提供完整的独立构建与测试命令。要先在干净目录完成构建，再判断功能是否迁移成功。
2. 正式图枚举跳过点目录。现有校验器只枚举正式根，不能据此宣称候选方案已校验。候选校验应读取叠加后的目标，不能简单递归扫描全部草案。
3. 当前批准逻辑调用 `cleanupSiblings()`，且部分“放弃”请求在差异归零时转为归档。新版本要求三个动作分别表达意图，不沿用隐式清理。
4. [建模规范](../data/skills/arch-modeling/SKILL.md) 允许正式图领先于代码，[演进规范](../data/skills/arch-evolve/SKILL.md) 要求目标写入沙箱。新版本统一为正式图描述现状。存量项目首次接入时需识别已有的未实现设计，详见第 11 节。
5. 基线差异算法可识别多种 Mermaid 实体，但仅把 `A --> B` 改为 `B --> A` 时，节点列表可能为空。首版以正文差异判断变更，不能用节点徽章数量判断是否收敛。
6. 现有 [建模规范](../data/skills/arch-modeling/SKILL.md) 仍允许在 `sequenceDiagram` / `stateDiagram-v2` 中写无 `.mmd` 后缀的自由文本 `见 impl/...`，而前端 [导航解析](../src/ui/nav-links.ts) 早已移除自由文本猜测与后缀补全。迁移时须统一收敛为可静态解析的链接语法，并在三套 Skill 中同步清理旧写法。

## 3. 目标架构与工程组织

### 3.1 运行时关系

```mermaid
flowchart TB
    User["用户"] --> Browser["浏览器看板"]
    User --> Agent["Coding Agent（Codex / Claude / Cursor 等）与通用 Skill"]
    User --> CLI["arch-model CLI（通用底座）"]
    Agent --> MCP["MCP stdio 适配器（增强层）"]
    Agent -->|可执行命令| CLI
    Agent --> Source["业务源码与项目测试"]
    Browser -->|HTTP| Server["工作区本地服务"]
    Server -->|SSE| Browser
    MCP -->|本地请求| Server
    CLI -->|读写请求| Server
    CLI -.->|离线只读校验| Checks["只读查询与校验"]
    Server --> Checks
    Server --> Writes["写入协调与恢复"]
    Server --> Flow["演进流程与复核"]
    Flow --> Writes
    Checks --> Model["架构图、批注、方案、基线与证据"]
    Writes --> Model
    Model --> Files["正式图与候选方案"]
    Model --> Git["Git 与按需源码快照"]
    Files -.->|变更通知| Checks
```

浏览器、MCP 和 CLI 通过同一个服务写入。Coding Agent 使用项目权限读取源码、修改业务代码、运行项目测试，通过 MCP（或等价 CLI）变更架构资产。Arch Model 不提供通用命令执行接口。Core 内部分工如下，各部分可以同包实现。

| 职责 | 输入与输出 | 必须保持的约束 |
| --- | --- | --- |
| 查询与校验 | 从磁盘快照生成正式树、候选树、差异、静态链接引用图和校验报告 | 包括首次打开在内的读取不修复、不写盘、不改变生命周期 |
| 写入协调 | 将图谱、批注、方案和证据变更排入建模根的唯一写队列 | 复查资源、权限、版本与操作 ID，统一处理删除、恢复和提交后通知 |
| 演进流程 | 管理目标清单、人工决定和授权，按档位判断动作是否可用 | 查询与写入共用同一规则，写入在队列内重新判断 |
| 基线与证据 | 保存图谱基线，严格档另绑定源码快照、批次、测试和复核 | 按需读取相关输入，过期结论不可复用 |
| 基础设施 | 文件系统、Git、渲染 Worker、监听、OS 文件句柄锁与恢复日志 | 通过接口注入，支持临时工作区和故障模拟 |

### 3.2 代码组织

```text
arch-model/
├── packages/
│   ├── contracts/      # DTO、Zod Schema、错误码和事件协议
│   ├── core/           # 领域模型、查询、静态链接解析、写入协调、工作流、证据和基础设施适配
│   ├── server/         # 本地服务、浏览器会话认证、HTTP、SSE 和静态资源
│   ├── web/            # React 看板、主题、国际化、交互状态和通用任务交接预览
│   ├── mcp/            # stdio 协议、进程标识和工具参数转换
│   └── cli/            # 命令入口、服务发现/自举、多宿主 setup 与离线只读校验
├── skills/             # 顶层工具无关 Skill 源（arch-modeling、arch-evolve、arch-review）
├── integrations/       # 宿主模板清单和可选交接适配器，目标见第 8 节
├── data/vendor/        # 固定版本的离线 Mermaid，许可声明见 THIRD_PARTY.md
├── examples/           # 可独立运行的样例业务项目
├── tests/e2e/
├── docs/
├── pnpm-workspace.yaml
└── tsconfig.json       # 单包共用的 TypeScript 配置
```

依赖方向从适配层指向核心。合约包不能导入 Node.js、React、Codex 或 DSH 类型。Web 与 MCP 只依赖合约及客户端，不访问存储。服务端和离线 CLI 可以构造 Core。核心不引用任何宿主 SDK。顶层 `skills/` 不得硬编码特定工具专有配置路径，各宿主差异集中在 `integrations/` 与 `arch-model setup <target>`。用静态导入检查与干净环境安装测试守住边界。

### 3.3 技术选型与分发

| 范围 | 拟选技术 | 选择依据 |
| --- | --- | --- |
| 运行时与工程 | Node.js `^22.22.2 \|\| ^24.15.0 \|\| >=26.0.0`、TypeScript、pnpm Workspace | CLI、服务与 Worker 采用同一运行时范围，按锁定的 jsdom 引擎约束验收 |
| 看板 | React 19、Vite、CSS Modules | 保留现有组件，构建后由本地服务同源托管 |
| 通信 | Fastify、SSE、Zod、MCP TypeScript SDK | 请求与单向刷新分离，工具和页面共享参数校验 |
| 数据 | UTF-8 Mermaid、YAML、Git | 保留可读、可比较的文件，无需数据库，索引可重建 |
| 测试 | Vitest、Playwright、样例 Git 仓库 | 覆盖纯函数、真实文件监听、浏览器和跨进程链路 |

独立的 `arch-model` CLI 包随附 Web 静态资源、渲染 Worker、离线 Mermaid、通用 `skills/`、战斗样例和 [CLI 使用指南](cli.md)。多宿主 `setup` 模板和适配器编入构建产物，TypeScript 源文件、设计与验收记录、历史资料留在源码仓库。`jsdom` 固定为 [30.0.1](https://registry.npmjs.org/jsdom/30.0.1)，通过包管理器安装。Node.js 启动预检与 [package.json](../package.json) 的运行时约束一致，版本不符时在加载 Worker 前提示支持区间。升级依赖时重验运行时交集。通过 `import.meta.url` 定位 Worker 与 `data/vendor/mermaid.min.js`，支持从任意业务目录启动。保留 [MIT 许可证](../LICENSE) 和[第三方资源声明](../THIRD_PARTY.md)。

## 4. 工作区与本地服务

### 4.1 工作区绑定

1. CLI 使用显式 `--workspace` 或启动目录。MCP 由启动目录或启动配置环境变量确定项目目录，无法定位有效工作区时拒绝写入。输入路径先经 **`fs.realpath.native()`** 解析真实绝对路径（Windows 下正确展开目录联接 Junction、符号链接并归一盘符与实际目录大小写），再从根目录向下查找 `.arch/`：根下优先，其次选最浅层唯一匹配。并列匹配返回候选列表，由用户在本地指定子项目。
2. 锚定统一坐标系。一旦定位到唯一物理 `archRoot`，**`archRootId` 由 `fs.realpath.native(archRoot)` 的规范路径摘要决定**（`stat.dev/ino` 仅作同机辅助校验，不强依赖网络盘或特殊文件系统上可能不稳定的 `ino`）；`instanceId` 标识本次服务进程；关联的源码与相对路径基准统一锚定到 **`projectRoot = dirname(archRoot)`**。图路径相对 `archRoot`，源码、测试、工作目录和交接中的业务路径一律相对 `projectRoot`。仅 Git 适配器在内部将项目路径与 `repoRoot` 相对路径双向转换，按路径段裁去项目前缀，拒绝越界、跨根和链接逃逸。服务发现、排他写锁、任务、审批和证据均锚定在 `archRootId` 与 `projectRoot` 上，不能仅通过远端 URL 推断两个本地目录相同。
3. **Monorepo 父目录与子项目共享同一坐标系。** 若父目录（如 Monorepo 根）和子项目目录都发现了同一个物理 `.arch/`，两者复用同一个写服务并自动对齐到统一的 `projectRoot = dirname(archRoot)`，不会隐式把父目录下的其他兄弟子项目纳入读写范围，也**不会因为客户端启动目录不同而降级只读或触发破坏性的“重绑作废任务与证据”**。
4. 没有建模根时先展示空视图，只有显式初始化（`init`）才创建目录。初始化与服务发现共用基于真实父目录与规范化目录名的路径锁，创建后在锁内复查 `fs.realpath.native()`。
5. 绑定成功后固定物理建模根。新增同名目录不能改变写入位置。仅当物理 `.arch/` 目录本身被移动、删除重建或替换为符号链接时，服务立即停止写入并标记待核验，重新绑定后核对历史数据。不同 Git Worktree 的物理 `archRoot` 不同，各自拥有独立的 `archRootId`、写服务、授权和临时方案，彼此完全隔离。

### 4.2 实例生命周期

- **跨平台用户状态目录 `<userStateDir>`**：运行期发现文件、写锁、恢复日志、交接任务和演进归档均存放在当前用户专属状态目录，绝不写入业务仓库：
  - Windows：`%LOCALAPPDATA%\arch-model\`（依赖当前用户 Profile 的 NTFS ACL 保护，**严禁在 Windows 上执行 POSIX `0600`/`0700` mode 位检查**导致启动失败）；
  - macOS：`~/Library/Application Support/arch-model/`；
  - Linux：`$XDG_STATE_HOME/arch-model/`（默认 `~/.local/state/arch-model/`；锁与发现文件可放在 `$XDG_RUNTIME_DIR/arch-model/`，目录 `0700`、文件 `0600`）。
  - 内部固定划分为 `runtime/<archRootId>/`（排他锁 `writer.lock`、发现文件 `server.json`、在途 WAL 日志）、`tasks/<archRootId>/`（任务上下文）与 `archives/<archRootId>/`（归档包）。
- **单写者锁。** 验证 `server.json` 中的实例、根身份和协议版本，优先复用。新服务先对固定的 `runtime/<archRootId>/writer.lock` 取得非阻塞排他锁，再恢复日志、发布发现信息。进程持有同一不可继承的句柄至退出，不替换或删除锁文件。失联但锁忙时报告占用，崩溃释放后可接管，禁止按 PID 抢锁。
- **锁的实现与分发。** 写服务和初始化命令共用一个仅封装加锁与释放的 Node-API 模块，Windows 用 `LockFileEx` 锁定约定的首字节，Unix 用 `flock(LOCK_EX | LOCK_NB)`。按支持的系统、架构及 Linux libc 发布与 CLI 同版本的预编译 `.node` 可选平台包，打包时保留外部加载。M0 在 Windows、macOS、Linux 干净环境验证安装和互斥后才声明支持。缺包、ABI 不符或文件系统不支持锁时说明原因和修复方式，保留离线只读，禁止回退到 PID 或文件存在性判断。
- **按需自举与 Stdio 管道严格隔离**：`arch-model mcp` 或写入型 CLI 未发现活跃本地服务时，自动在后台拉起守护服务。`spawn` 后台服务**必须显式设置 `detached: true`、`stdio: 'ignore'`、`windowsHide: true` 并调用 `child.unref()`**，严禁子进程继承 MCP 的 `stdout`/`stdin` 句柄（防止任何日志打崩 MCP JSON-RPC 流或在 Windows 下挂死管道关闭）。
- 监听 `127.0.0.1` 的系统分配端口。协议不兼容时给出版本提示，不允许两个写服务同时管理同一建模根。浏览器连接、MCP 租约、活跃请求及未完成写操作共同决定空闲状态；最后一个客户端离开后可延迟退出，长驻 MCP 下次工具调用若发现服务已退出则透明重新自举。显式前台 `serve` 保持运行直至用户停止。
- 关闭时先停止接收写入，等待已提交操作完成，关闭事件流、监听器和 Worker，最后释放本实例的发现信息与 OS 文件句柄锁。
- CI 和离线只读命令可直接加载核心。发现文件扫描期间版本变化时返回“输入已变化”，不把混合版本的结果视为一次通过。

## 5. 架构文件与批注协议

### 5.1 业务仓库布局

```text
MyGame/
├── src/
├── tests/
├── AGENTS.md                       # 可选的团队约定
└── .arch/
    ├── context.mmd
    ├── battle/
    │   ├── context.mmd
    │   ├── domain.mmd
    │   ├── flow-combat.mmd
    │   └── impl/
    │       ├── seq-normal-attack.mmd
    │       ├── state-battle.mmd
    │       ├── class-skill.mmd
    │       └── data-battle.mmd
    └── .evolve/
        └── battle-kernel/
            ├── proposal.yml
            ├── .manifest.json       # 范围、覆盖意图、基线清单与目标版本
            ├── .base/               # 创建或重建基线时保存的原始图
            ├── .reviews.json        # 候选本地讨论及来源
            ├── .lifecycle.json      # 决策、档位、授权，严格档另存批次和证据引用
            ├── .evidence/           # 仅 strict 按需创建
            └── battle/
                ├── domain.mmd       # 有意替换的正文
                └── impl/seq-action.mmd
```

架构层描述上下文、领域模型与业务流程。实现层按需放入时序图、状态机、类契约、数据契约和局部流程。流程图可在两层使用。文件名沿用 [inferDiagramKind](../src/types.ts) 的七类识别规则，未知文件以普通图展示，不因命名丢失内容。首版跨图下钻仅承诺两种可校验写法。流程图和类图用 `click Node href "./target.mmd"`，时序图和状态图用独占一行的 `%% @link <锚点> ./target.mmd "说明"`，如 `%% @link #2 ./seq-pay.mmd "支付"`。时序锚点为参与者 ID 或从 1 开始的消息步骤号，状态锚点为显式状态 ID。其他语法不猜测路径，旧链接在迁移预览中提示转换。

正式图及尾注随业务代码提交。临时目录 `.arch/.evolve/` 默认建议加入业务仓库忽略规则，初始化前展示差异，保留原规则，不自动取消已有跟踪。跨机器使用显式导出与导入。运行凭据、缓存、演进归档和视图偏好统一存入 `<userStateDir>`，不进入 Git。上述点文件均是拟新增或升级的内部格式。保留 `proposal.yml` 的已有业务字段，内部文件带 `schemaVersion`，首次迁移按第 11 节办理。

### 5.2 文件格式与身份

下例沿用现有 [批注编解码](../src/annotations.ts) 的单行尾注格式。

```mermaid
flowchart LR
    Attack["普通攻击"] --> Damage["伤害计算"]
    Skill["主动技能"] --> Damage

%% @review id=r-8f3k2a author=human kind=question status=open targets=Attack,Skill | 两条入口是否可以共享行动执行器？
%% @reply to=r-8f3k2a author=agent:codex | 已在候选方案 battle-kernel 中给出统一入口。
```

服务新建批注时生成 `r-` 加 8 位小写字母或数字。在写队列内对目标持有者重新查重，碰撞最多重抽 5 次，耗尽则报冲突且不落盘。读取兼容 `^r-[a-z0-9]{6,12}$`（含上例六位 ID）和旧数字编号 `^r[0-9]+$`，回复的 `to` 始终引用实际 ID。普通编辑原样保留，图内已有重复项报错。仅跨图迁移发生冲突时给迁入项换号，同步更新回复和关联引用，保留来源键与 `originReviewId`。并发校验持有者键与 `threadDigest`。行号只定位错误，作者字段仅展示来源。

| 类型 | 语义 | 处理方式 |
| --- | --- | --- |
| `proposal` | 设计意图与取舍 | 评审时确认或修订说明 |
| `impl` | 待实现任务 | 默认按普通讨论处理，严格档由独立复核者确认完成 |
| `question` | 待人工判断的问题 | 用户答复后更新关联决策 |
| `design` | 设计缺陷 | 修改目标并复核 |
| `commonality` | 未提取的重复逻辑 | 说明共用边界或保留差异的理由 |
| `accidental` | 无收益的复杂度 | 对照源码核实消除效果 |
| `drift` | 图与代码偏差或实施受阻 | 暂停受影响部分，确认修图还是修代码 |

支持整图 `diagram`、节点、分组、参与者和时序步骤 `#N`。范围选择展开为目标集合，记录当时的步骤文本摘要。目标消失、顺序改变或身份不明时保留原文，要求重新定位，不能凭相似标签自动改绑。回复跟随主批注，状态沿用 `open`、`resolved`。

**一个讨论只由一个资源持有。** 持有者键为 `(archRootId, ownerProposalId, path, reviewId)`。正式讨论的 `ownerProposalId` 为 `null`，候选讨论使用持有方案的 ID。显示讨论的视图可以与持有者不同。

| 场景 | 读取与写入规则 |
| --- | --- |
| 正式图上的讨论 | 读写正式 `.mmd` 尾注。候选视图只引用原讨论，正式回复和解决状态实时可见 |
| 候选独有问题 | 写入方案的 `.reviews.json`，记录路径、稳定 ID、锚点、线程版本、回复与状态。不会为了批注复制正文，新增和替换图也使用同一候选讨论存储 |
| 从正式讨论派生问题 | 显式创建新 ID，保存 `originReviewId` 和来源键。两条讨论独立解决。直接回复继承讨论需切换并确认原视图 |
| 统计与归档 | 按持有者键去重，派生问题分别计数。目标已删除的图仍在处置列表中，归档保存讨论快照及来源，避免正式图后续变化改写历史 |

**候选批注读取护栏。** 由于候选独有讨论统一存在 `.reviews.json` 而非候选 `.mmd` 末尾，`arch_get_diagram` 与 `arch-model diagram get --proposal <id>` 默认返回合并了正式继承讨论与 `.reviews.json` 候选讨论的完整视图（包含结构化讨论列表与来源标记）。三套 `SKILL.md` 必须强声明：**严禁 Agent 使用宿主原生读文件工具直接裸读 `.arch/.evolve/` 下的 `.mmd` 代替服务查询**，防止漏读候选讨论或绕过版本校验。

批准后可追加讨论和回复。新增问题按第 7.6 节区分阻止验收与暂停实施，已有复核按影响失效。删图前须迁移仍在处理的讨论，或由用户逐条确认关闭并保存理由和快照。严格档未通过阶段二的 `impl` 只能迁移，按上述规则保留来源映射。所有操作校验持有者与版本。

### 5.3 资源身份与写入边界

对外只接受带类型的资源标识。浏览器、MCP、CLI 共用 Core 解析器，工作区和建模根由已验证的连接提供。

```typescript
type DiagramResource =
  | { kind: "formal", path: string }
  | { kind: "candidate", proposalId: string, path: string }

type ProposalResource = { kind: "proposal", proposalId: string }
```

`path` 必须是图谱根相对的 `.mmd` 路径。拒绝绝对路径、上级段和内部点目录，包括 `.arch`、`.evolve`、`.base` 和 `.evidence`。兼容旧调用时由适配器先去除唯一的正式根前缀，再走同一校验。服务按类型选择物理根，任何图谱入口均不能访问内部元数据。方案文件只能通过专用操作修改，保留名与文件名冲突一律拒绝。图内导航的相对链接须先按当前目录解析，禁止越过根后再折返。导入与恢复也执行相同检查。

### 5.4 版本与并发

对外接口高频携带的乐观锁版本只有三个：单图 `revision`、方案 `proposalRevision` 与生命周期 `stateRevision`；其余 `bodyDigest`、`baseRevision`、`targetDigest` 为服务端按确定性规则计算与冻结的内容摘要，客户端无需手工拼装。

| 版本 | 角色与输入 | 用途 |
| --- | --- | --- |
| `revision` | 客户端乐观锁。由资源键、实际来源、完整文件字节及该图关联讨论版本构成，继承视图包含正式来源版本 | 防止遗漏回复、来源切换和并发覆盖 |
| `proposalRevision` | 客户端乐观锁。由基线、候选清单、文件版本、元数据、讨论、决策及相关正式视图版本构成 | 防止批准或执行过期预览 |
| `stateRevision` | 客户端乐观锁。服务提交的生命周期版本，含门禁档位、授权世代、暂停决定及可选的严格档记录版本 | 防止并发转换、撤销后执行和重复归档 |
| `bodyDigest` | 服务端内容摘要。按下述规则归一后的正文摘要 | Git 差异、三方比较、正式基线和收敛判等 |
| `baseRevision` | 服务端基线摘要。创建或重建时冻结的路径、存在性和正文摘要 | 识别两次设计之间正式图发生的变化 |
| `targetDigest` | 服务端目标摘要。经审查的作用域、完整目标路径与模式、目标正文摘要、删除项、任务约束及关键裁决；仅批注项归为继承，忽略回复与讨论状态 | 保护设计意图。普通回复、执行进度和时间不改变它 |

Core 提供唯一的正文规范化函数。输入为 UTF-8，去开头 BOM，先将 CRLF 与 CR 统一为 LF，再识别并剥离合法尾注，去除末尾空行，保留其余空格、普通注释和连线。没有尾注也走同一流程。写盘保留原换行风格。**尾注词法边界明确限定为：仅匹配 `^\s*%%\s*@(review|reply)\b`（大小写不敏感）的注释行进入尾注解析与语法校验**；其他普通 `%%` 注释（含 `%% @link`、`%% @author`、`%% TODO` 等）一律视为正文注释原样保留，绝不误报错误尾注。若合法 `%% @review` / `%% @reply` 出现在正文中间，解析时正常读取，服务写回时在不改变正文行与讨论相对顺序的前提下统一收拢至文件末尾。语法损坏的尾注、重复 ID 和孤立回复报告行号并阻止自动重写。不得继续用不同的 `trimEnd` 和尾注过滤分支各自计算差异。清单按规范路径排序，结构化输入按版本化的固定字段顺序序列化，用 SHA-256 计算摘要。不存在与空正文用不同标记。

1. 每次写入使用第 8 节的 `OperationContext`，携带 `operationId` 和适用的预期版本。创建物理资源显式传 `expectedRevision: null`。首次覆盖继承图还要提交 `expectedSourceRevision`。已有资源要求当前版本。候选批量操作另检查方案版本及所涉每个文件的版本。
2. 写队列内重新读取资源、生命周期和授权，校验权限与输入版本。冲突返回最新版本及变化对象，保留客户端草稿，不用旧正文自动重试。
3. 仅接收正文的接口不能夹带评审指令。服务合并原合法尾注，用同目录临时文件写入，复查原版本后原子替换单文件。无变化跳过写入。删除由同一服务先检查批准清单、有效引用和讨论处置，再保存恢复副本并删除。
4. 成功提交后返回新版本，更新查询缓存和通知。多文件事务按第 10 节处理。队列不能约束外部编辑器，在复查与替换之间仍有并发窗口，保留可恢复副本并重新核对实际结果。

## 6. 可视化看板与实时更新

### 6.1 页面组成

| 区域 | 主要交互 | 可复用组件 |
| --- | --- | --- |
| 顶栏 | 工作区名称、当前视图、Git 对比、演进、校验、交接任务 | `EvolutionLens`、`BoardClient` |
| 左栏 | 目录搜索、折叠实现层、只看变更、未解决批注计数 | `TreeNavigator`、`board-state` |
| 中栏 | 图形、源码、行差异，缩放、平移、下钻、历史导航、多选与时序区间 | `DiagramStage`、`DiagramRenderer`、`AnnotationLayer` |
| 右栏 | 节点详情、讨论串、候选账本、需求裁决和交接预览 | `ReviewSurface`、`selection-context` |
| 底部状态 | 校验范围与结果、连接状态、候选剩余差异、验收状态 | 新增状态摘要 |

沿用严格 Mermaid 模式，不执行脚本回调。基线 [导航逻辑](../src/ui/nav-links.ts) 可处理已有链接，[批注层](../src/ui/AnnotationLayer.tsx) 可定位图元。`%% @link` 是注释，不会自动生成 SVG 链接。Core 按当前有效视图解析第 5.1 节的两种写法，返回 `links[]`，每项含来源图、行号、锚点类型和 ID、说明、原路径、解析后的目标资源与诊断。重复的相同绑定去重，同锚点指向不同目标、锚点缺失或歧义、越界和目标已删除均报错并禁用跳转。

看板将有效记录绑定到对应节点、状态、参与者或步骤旁的可聚焦链接按钮。拦截原生图内点击，按同一记录导航并保留候选与历史。语义锚点有效但找不到 SVG 图元时，右栏提供带行号的可键盘操作链接。切换视图重建绑定，禁止回退到同名正式图。外部链接另行处理。

### 6.2 视图与比较规则

| 视图 | 基准 | 当前内容 | 特殊情况 |
| --- | --- | --- | --- |
| 现状 | 无 | 正式图 | 没有图时展示初始化入口 |
| Git 对比 | 当前工作树对应的 HEAD | 正式图工作区正文 | 按下表区分无基线、路径变化、冲突和命令失败 |
| 候选对比 | 当前正式图 | 候选叠加后的目标 | 新增、修改、计划删除和未改动分别显示，计划删除项可查看原文 |

批注变化驱动计数和刷新，但不标记为架构正文变化。节点差异辅助定位，行差异始终可查看。只改变连线时显示“正文有变化”，后续增加独立的边差异。切换候选后优先保留当前路径，若筛选隐藏了当前图则显示跳转原因。对已删除图的只读预览不能当作仍存在的导航目标。
### 6.3 Git 状态与差异来源

比较固定提交的树与当前磁盘文件的并集。Git 状态用于列出暂存、未暂存和冲突信息，不能作为唯一的文件清单。固定本轮 HEAD 的对象 ID，使用可区分带空格和中文文件名的 NUL 分隔结果，完成后复查基线。

| 情况 | 看板和 CLI 行为 |
| --- | --- |
| 无仓库、未产生首个提交 | 分别显示“未启用 Git”“尚无 HEAD”。可列出本地文件，不生成虚假的零差异结论 |
| 新增、未跟踪 | 标明来源，新文件按当前正文展示。排除内部方案目录 |
| 已暂存、未暂存或二者都有 | 同时标记索引状态与工作树状态。正文比较始终使用 HEAD 和磁盘，纯尾注差异只更新讨论 |
| 删除 | 保留 HEAD 路径与只读原文，即使最后一张图已删除也显示 |
| 重命名 | 识别到重命名时展示前后路径和正文差异，无法可靠配对则展示删除与新增 |
| 合并冲突 | 显示冲突路径，阻止涉及该路径的批准和归档，等待用户解决 |
| Git 执行失败、超时、读取中切换提交 | 显示不可用或正在重算，保留有时间标识的旧结果，不能当作无变化或未跟踪 |

Git 对比与方案比较相互独立。后者使用创建基线、正式现状与候选目标三方数据，即使工作区没有 Git 也可运行。

### 6.4 实时更新与断线

```mermaid
sequenceDiagram
    participant A as Coding Agent
    participant S as 本地服务
    participant F as 工作区文件
    participant B as 浏览器看板
    B->>S: 订阅当前方案
    S-->>B: ready 与完整目录树
    A->>S: 提交正文与预期版本
    S->>F: 比较版本并写入
    S-->>A: 返回新版本
    F-->>S: 文件变化
    S-->>B: changed 与更新后的树
    B->>S: 获取当前图与讨论
    S-->>B: 返回内容与版本
```

沿用 [事件协议](../src/dto/stream.ts)。`ready` 和 `changed` 携带完整目录树，`heartbeat` 和 `error` 不携带树。订阅绑定当前方案。切换时撤销旧请求并递增客户端订阅序号，丢弃过期帧和旧图响应。

外部直接改图也应触发刷新。监听器失效、目录整体替换或连接中断后，重新发现已绑定根下的文件并取得完整快照。离线时展示最近一次内容和过期标记，禁用修改。恢复后先比较草稿版本。只在当前节点仍可定位时恢复选中状态和视角。

候选损坏或消失时使用 `candidateInvalid`、`candidateCleared` 提示。允许用户查看明确标识的正式图预览。候选写请求必须失败，不得偷偷写回正式图。

| 变化来源 | 检测方式 | 失效与刷新 |
| --- | --- | --- |
| 正式图、候选、讨论和内部记录 | `.arch/` 根内文件监听与服务提交事件合并 | 刷新受影响的树、图、讨论与方案，重算阻塞项 |
| Git HEAD、索引及工作树状态 | 服务启动时通过 `git rev-parse --git-path` 定位当前工作树的 `HEAD`、`index` 和 `logs/HEAD`。缺少 `logs/HEAD` 时额外监听 `refs/heads`，覆盖已暂存且首次提交未改动索引的情况 | 收到事件、窗口恢复焦点或重连时刷新差异。分支切换时暂停旧任务并复核范围 |
| 业务源码、测试、配置和依赖 | 不常驻监听。严格档按第 7.8 节在复核、授权、批次、测试、归档和手动复查时取快照 | 发现受控输入漂移时标记对应结论过期。默认档日常刷新不扫描源码 |

新增独立的状态失效通知，携带递增序号、类别与状态版本。旧视图流仍按原 DTO 发送树帧，客户端收到失效通知后按需重取状态。丢号和重连均重取完整快照。监听只是提示，批准、授权、实施写入、验收和归档前必须直接复查相关输入。仅因应用读到变化，不得自动授予权限或补写旧基线。

## 7. 架构演进与人工决策

### 7.1 方案元数据

每个候选位于 `.arch/.evolve/<proposal-id>/`。沿用 [元数据解析器](../src/proposal-overlay.ts) 和 [方案类型](../src/dto/proposal.ts)。新建 ID 推荐小写字母、数字和连字符，读取时兼容原 ID 规则。目录 ID 与相对路径分别校验。

```yaml
title: 统一战斗行动执行内核
status: draft
strategy: model-shift
scope:
  - battle
summary: 普通攻击与技能共用行动入口，伤害结算保留独立规则。
complexity:
  eliminatedAccidental:
    - 两套行动调度和重复的目标筛选
  localizedEssential:
    - 行动顺序与伤害结算规则
  newAbstractions:
    - ActionExecutor
edgeDecisions:
  - id: legacy-order
    diagram: battle/domain.mmd
    targets: [Attack, Skill]
    rule: 是否保留同帧行动的旧排序规则
    cost: 需要维护一条兼容排序路径
    verdict: pending
deletedDiagrams:
  - battle/impl/seq-normal-attack.mmd
```

策略沿用 `localize`、`model-shift` 和 `refine-and-shift`。小变更可以省略复杂度条目和裁决清单。登记了 `edgeDecisions` 时，`pending` 和 `discuss` 在账本中保持未决并阻止批准。用户可从裁决项查看关联图谱。用户裁决 `keep` 或 `cut` 后，Agent 按结论调整目标图，保留裁决和理由。`cut` 表示舍弃该需求，不自动删除图谱，也无需为已移除的节点撤回裁决。

### 7.2 范围和批准清单

保留 YAML 的 `scope` 作为请求改变的业务范围。新方案必须显式填写规范的文件或目录路径。目录按路径段匹配，`battle` 不匹配 `battle2`。全项目须显式选择根 `.` 并展示影响清单。旧版空数组或缺失值可只读展示，标为“范围未确认”，禁止写入、批准和实施，不能推断为全部授权。

| 范围 | 构造方式 | 执行规则 |
| --- | --- | --- |
| `readScope` | 业务范围与为理解依赖所需的只读图谱、源码位置 | 不超出用户授权的工作区和项目权限，扩大读取范围需确认 |
| `changeScope` | 从 `scope` 展开的可设计路径和允许新增的目录 | 创建、替换、删除及重命名两端均校验。批准时缩小到具体目标文件 |
| `reviewScope` | 所有变更、仍继承的域内图、直接和传递受影响的引用、反向引用及相关源码与测试 | 按图遍历并去重。跨域引用默认只读，若需修复其正文须扩展变更范围并重新复核 |
| `sourceScope` | 相对 `projectRoot` 的源码、依赖、配置和测试路径，区分只读输入与可修改项。严格档另关联 `impl` | 业务域名不推导源码写权限。执行前核对授权，验收时检查实际变化，未解释的越界修改阻止通过 |

基线建立时枚举路径并校验依赖。审批预览显示所申请范围与最终清单之差。服务禁止写入范围外的候选文件，外部引入的越界文件和删除项列为冲突。图中引用落到读取范围外时报告未覆盖，不能直接跳过。域外独立的历史坏图可作为健康检查问题保留，不能自动扩张本次变更权限。

**批准清单**使用 `added`、`modified`、`deleted`、`inherited` 四个互斥集合及单独的只读 `dependencies` 集合，另附 `sourceScope` 和复核文件列表。每个图项含路径、基线存在性和摘要、目标存在性和摘要、来源及可选的工作项关联。不得把“允许新增的目录”当作批准后可任意新增文件的授权。修改范围、关键裁决或任务边界时，设计复核和旧批准不得沿用。

### 7.3 候选图的覆盖意图

`.manifest.json` 记录基线版本、范围和每条显式覆盖意图。未声明路径默认继承。每项包含 `path`、`mode`、`baseDigest` 和适用的 `targetDigest`。审批使用不可变清单快照，不能用实施中实时计算的新增、修改和删除计数替代它。

| 模式 | 存储与读法 | 正式正文变化时 |
| --- | --- | --- |
| `inherit` | 继承正式图，无候选正文文件 | 草案跟随最新正式图。批准后比对被冻结的继承摘要 |
| `annotation-only` | 只存候选讨论，正文继续继承。直接批注不会生成同路径 `.mmd` | 跟随最新正文并复查锚点，不产生回滚目标。批准清单按继承处理，批准后添加讨论也不重写冻结清单 |
| `replace` | 有意替换已存在的正式图，存独立目标正文 | 执行三方比较，不可静默覆盖正式变化 |
| `create` | 基线不存在，候选提供新正文 | 同名正式图出现时核对内容和来源 |
| `delete` | 删除清单列出路径，不保存同路径候选正文 | 目标树去除该图，比较视图保留只读历史，正式图消失后复核删除来源 |

方案中的 `deletedDiagrams` 与 `delete` 集合须完全一致。删除同时提供目标正文、替换缺少文件、继承项出现无声明副本、对不存在的基线文件要求删除，都阻止批准。外部编辑已有候选正文可重新扫描，但必须显示具体变化并使旧复核失效。写入候选图时同时提交覆盖模式与预期来源版本。只有显式编辑正文才能将仅批注项转为替换。旧数据无法区分复制与替换时，先请用户确认来源。

### 7.4 创建基线与三方比较

创建草案时将域内和依赖图的规范正文、存在性与路径保存为只读 `.base/` 快照，清单保存 `baseRevision`、各项摘要和可用的 Git 提交号。新路径记录“缺失”。没有 Git 或包含未提交图时依然可以重建原始比较。将批注按第 5 节单独处理，不能从旧快照复活已解决的讨论。

令 B 为创建基线，C 为当前正式正文，T 为显式候选目标。按正文摘要和存在性比较，缺失也参与比较。

| 条件 | 草案阶段 | 已授权实施阶段 |
| --- | --- | --- |
| 继承或仅批注 | 读取 C，基线有变化则刷新预览并复查依赖 | 与冻结的继承摘要不符时暂停，不能擅自改为替换 |
| C 与 B 相同 | 展示 B 到 T 的设计变化 | C 与 T 不同则仍待实施 |
| C 与 T 相同 | 标记正式图已经包含相同结果，重新确认是否仍需要该任务 | 可从剩余差异移除，仍需核验变更来源和相应档位的验收条件 |
| T 与 B 相同但 C 已变 | 不推断用户要回退。用户选择继承 C 或明确保留旧目标 | 只接受已登记的中间结果，否则标记基线变化 |
| B、C、T 各不相同，或创建、删除与并行修改冲突 | 展示三方内容，要求逐项合并、采纳现状或保留目标 | 服务记录的授权写入结果（严格档另关联批次）可继续实施，其他变化阻止推进 |

`rebase` 只对草案开放。预览逐项列出变更和引用影响，用户确认冲突处理后再复读 B、C、T 版本。提交时保留旧快照，生成新基线和目标清单，撤销旧任务与设计复核。无变更意图的正文副本须显式改为继承。批准后的方案需要重建基线时，尚未实施可先撤销，已有实施进度则走修订与替换流程。

### 7.5 图谱校验与覆盖率

检查器先构造所选视图的有效图集合，再解析路径请求。候选校验复用正文和导航解析器，检查元数据、覆盖清单、解析、渲染、引用和决策锚点。计划删除项只存在于比较树，不能作为有效跳转目标。每个请求路径独立核对。目录按路径段展开，重叠项只扫描一次，显式缺失项不能在过滤时丢掉。

全量候选校验和变更验收按 `edgeDecisions` 逐项核对。`keep` 要求图及全部锚点存在于目标视图 T。`cut`、`pending`、`discuss` 允许每个锚点在 T 或方案保存的同路径基线 B 中定位，实施后仍可追溯。未指定锚点时只核对图是否存在。无法定位时报告 `decision` 阶段错误。用基线定位裁决不会恢复已删图的跳转，也不改变删除验收条件。

| 报告字段 | 约定 |
| --- | --- |
| `requestedPaths`、`scannedPaths` | 记录原始请求和实际逐图尝试的路径，另列展开后的 `expectedPaths` |
| `missingPaths`、`skippedPaths`、`failures` | 分列缺失、未完成及失败路径与阶段。记录取消、超时和不可读取的原因 |
| `view`、`coverage`、`inputRevision` | 绑定正式或候选视图、局部或全量或验收范围、输入快照 |
| `complete`、`passed` | 完整覆盖预期集合、无缺失与跳过、快照稳定才算完整。完整且无失败才可通过，空集合另按下述规则判定 |

- **健康检查**枚举整个指定视图，`--all-proposals` 分别生成各方案的完整结果，损坏方案也要出现在报告中。局部校验不得充当全量报告。
- **变更验收**对完整 `reviewScope` 校验。批准前检查有效目标和引用关系，验收前同时检查当前正式与目标视图。域外错误仅在影响本次依赖、反向引用或使覆盖范围无法确定时阻塞。全局扫描结果与验收结果分别显示。
- **空集合**默认 `status=empty` 且 `passed=false`。删除最后一张图时，必须有可核对的非空删除清单、明确的空目标意图、零悬空引用及用户确认。批准时校验待删除基线，验收时核对实际缺失，单独记录删除验收结果，不能将零张图的渲染报告改成通过。
- **错误分类**区分图错误与校验器故障。显式请求一张存在和一张缺失图时，继续校验存在项，但整份报告不完整且不通过。输入改变时作废本次报告。
- **离线渲染能力边界**：基于 Node Worker + `jsdom` + 离线 Mermaid bundle 的 `check` 使用固定几何桩值（`getBBox`），负责保证 Mermaid 语法解析、DOM 渲染无异常、覆盖清单自洽及静态链接/锚点有效；真实的文字溢出、节点重叠与视觉排版美观度由浏览器真实 SVG 渲染和 Playwright 端到端测试把关。

### 7.6 两档共用的批准与验收规则

默认路径是 **提出草案 → 用户批准并授权 → 按实现更新正式图 → 用户验收归档**。小改动不必填写复杂度账本、拆工作项或创建交接任务。下表是两档的完整差异。

| 动作 | `standard` | `strict` 在共同条件上的变化 |
| --- | --- | --- |
| 批准前 | 范围和基线明确，候选通过第 7.5 节验收，无冲突、未决裁决或阻塞设计问题 | 另需独立设计复核，逐项放行 `impl` |
| 用户批准 | 固定清单和 `targetDigest`，同时签发 `authorizationId`。选 `--lock-only` 时另行 `authorize` | 批准只锁目标，必须另行授权 |
| 实施 | 按方案和授权直接更新正式图。每次写入校验范围、版本和授权，保留路径及结果摘要 | 另需显式批次，绑定工作项、源码快照和测试 |
| 待验收 | 持有效授权，目标未漂移，新增、修改、删除差异归零，双视图验收通过，无未处置的相关讨论、异常或已知失败 | 还要结束所有批次并核实必需测试。留待阶段二核销的 `impl` 可保持开放 |
| 归档 | 用户对照实现和校验结果，确认归档 | 另需阶段二独立复核通过，`impl` 全部关闭、证据仍有效 |

**档位来源。** 唯一机器默认值是 `.arch/config.yml` 的 `governance`，缺省为 `standard`。`AGENTS.md` 只写协作建议。草案可在 `proposal.yml` 请求升档，批准预览又可由用户在看板或 CLI 指定 `--governance strict`。依次取较严者，显式降档请求或非法值报错。预览显示来源、有效档位及缺项。批准时临时升档若缺少复核，返回缺项并保留草案，用户可保存升档选择后补齐复核。实际批准时重新核对配置与预览。

批准将有效档位、目标与授权世代写入 `.lifecycle.json`。之后项目默认值变化仅提示差异并影响未批准方案。活动目标保持冻结档位，不能靠改配置降档。主动升档先停止原授权，再按新档复核和批准。未实施可撤销回草案，已有进度则以当前现状建立修订草案，保留旧记录。

**存储与显示。** 活动方案只持久化 `proposal.yml.status` 的 `draft`、`approved` 及相应决策、授权、暂停和实施记录。旧 `approvedFingerprint` 仅作历史基线。一个根允许多个草案，写队列内最多批准一个活动目标。以下实线表示人工决策，待授权、实施中与待验收均是已批准目标的视图。

```mermaid
stateDiagram-v2
    [*] --> Draft
    Draft --> Approved: 批准
    Approved --> Draft: 未实施时撤销
    Draft --> Discarded: 放弃
    Approved --> Archived: 验收并归档
    Approved --> Superseded: 确认替换
    Approved --> Aborted: 确认中止
```

Core 用一个纯函数 `evaluate(action, facts, governance)` 返回显示阶段、允许动作和阻塞原因。无授权显示待授权，授权后默认显示 `Converging`，符合表中待验收条件时显示 `Reviewing`。暂停、恢复冲突、目标漂移等阻塞原因优先显示。两档共享文件、操作与判定函数，无需两套状态机。

1. 每次相关写入提交后，服务按新版本重算剩余差异和讨论。差异归零即按第 7.5 节检查两套视图，发出状态刷新通知。校验中显示待检查，收到过期结果直接丢弃。默认档没有批次对象、结束事件或单独的“提交验收”命令。
2. `proposal status`、看板刷新、重连、重启及 `check --proposal <id>` 对已批准目标按相同规则求值。没有当前版本的报告时按需重验。草案仅检查目标。纯查询不写生命周期、不增加 `stateRevision`，不补发授权。结果失效立即撤下待验收提示。
3. `archive` 在写队列内重读目标、授权、讨论、正式与候选视图，重新验收并核对用户所见版本。严格档另核对最终输入与复核。任一项变化则返回具体差异，不能凭缓存或看板按钮归档。终态按第 10.4 节封存。

**异常处理。** 两档共用以下规则。

- 授权绑定根、方案、目标摘要、允许范围、世代和人工决定。外部变更不能代替授权或作为已确认进度。未登记的范围内变化需用户核对来源，越界或基线冲突未处理前阻止推进。目标、范围或关键裁决变化使旧批准、授权和交接失效。普通回复不改目标。
- 仅阻止验收的问题（如默认档测试失败）允许在原授权内修复。用户暂停、验收退回或发现实施越界时，停止相关实施并拒绝旧授权。允许补报真实结果、纠错与处置讨论，目标未变时人工 `resume` 复查并签发新世代，目标已变则修订。撤销同时撤销授权。外部命令可能仍在运行，须通知实施者停止并核对在途结果。
- 替换时原子核对双方版本及新目标的批准条件，撤销旧授权并封存旧目标，新目标按实际批准选项授权。中止时保留已实现部分、遗留问题和偏差，不自动回滚源码。只允许放弃草案。恢复历史归档创建无授权的新草案。

### 7.7 实施与复核

**共同约定。** 正式图只反映已实现部分，禁止整套复制候选来消除差异。正式图删除须由用户确认。只统计批准范围内正式与候选讨论、删除处置、依赖中明确关联的阻塞问题，按持有者去重。待实现项及明确关联到后续实施的诊断可以保持开放至实施，不能借此跳过未决设计问题。

**默认档。** 正常回复和解决讨论即可，无需 `impl`、独立会话、`.evidence/` 或源码快照。测试建议按项目约定运行，可把结果写在实施回复中。不提供测试结果显示“未报告”，不能显示通过。发现测试失败时实施者须以未解决的 `drift` 批注记录失败项（标记为测试失败，不能通过删除或清理跳过），修复后补充对应复跑成功的回复再解决。关闭这类批注时需明确确认已复跑通过，服务校验确认和关联回复，用户验收时核对内容。已知失败未处理则阻止验收，历史失败保留。服务不从自由文本推断通过，也不要求上传日志。用户可另请 Agent 只读复核。

**仅严格档增加以下步骤。**

1. 设计复核检查目标覆盖、引用、契约、复杂度、决策和实施边界。需要改码的变化关联稳定的 `impl` 和预期测试。新增图在候选挂单，删除图保留处置记录。独立复核者提交 `stage="design"`，逐项放行但保留 `open`。放行绑定基线、目标、范围与约束，普通回复不能代替。复核身份按第 8.3 节判定。
2. 单独授权后 `batch start` 登记工作项、预期文件、测试与起始输入。实施者只追加实施回复。用 `test record` 上报结果，`batch complete` 或 `batch fail` 保存结束快照、实际差异、命令结果与遗留问题。失败暂停相关实施，重新授权后重试创建新批次，关联原失败。最终按工作项核对成功后续结果，禁止改写失败历史。
3. 达到待验收条件后，独立复核者核对实现、测试、正式图及未声明的文件或依赖，提交 `stage="implementation"`。仅通过本次复核的 `impl` 可随结论一起关闭，按同一写入处理，防止先关单再补证据。输入漂移后旧关闭记录不再证明通过，重新复核受影响的项。用户最后确认归档。

### 7.8 严格档的输入与证据

以下结构只用于 `strict`。`implIds` 指工作项，独立于看板交接任务。设计阶段尚无批次和测试时相应数组为空。

```typescript
interface ReviewEvidence {
  id: string
  proposalId: string
  stage: "design" | "implementation"
  baseRevision: string
  targetDigest: string
  formalDigest: string
  sourceSnapshotId: string
  scopeManifestId: string
  implIds: string[]
  batchIds: string[]
  testRunIds: string[]
  findings: { reviewId: string, blocking: boolean, resolution?: string }[]
  reviewerId: string
  identity: { host?: string, hostSessionId?: string, mcpInstanceId?: string, sessionTag?: string }
  reviewedAt: string
  verdict: "passed" | "failed" | "unverified"
}
```

**源码快照按内容计算。** [Git 文件枚举](https://git-scm.com/docs/git-ls-files)提供候选路径。[忽略规则](https://git-scm.com/docs/gitignore)不会排除已经跟踪的文件。Git 状态可用于展示差异，无法单独标识工作树内容。

1. 冻结 `sourceScope` 中的源码、测试、配置、锁文件、显式输入及产物排除规则。Git 适配器从仓库根运行 `git ls-files -z --cached --others --exclude-standard`，按项目边界和范围过滤。纳入已跟踪、未被忽略的新增文件，以及显式输入和前次清单中的路径，以识别删除、重命名和被忽略但必需的输入。只排除声明为产物的非输入项。已跟踪的生成文件默认纳入，确需排除时预览列明，显式输入优先。
2. 所有路径转换为 `projectRoot` 相对路径，去重并按规范路径排序。读取当前工作树字节，按范围规则、路径、存在性和内容摘要计算 `sourceSnapshotId`。应存在的输入缺失、冲突、读取失败或读期间变化时报告不完整。保留缺失标记，明确的计划删除可通过。`HEAD` 只作追溯，无关提交不使结论过期。分支切换仍复查范围和绑定。
3. 确认无 Git 时仅按声明范围枚举并应用明确的产物排除规则。仓库内 Git 命令失败报告 `unverified`，不得悄悄切换为无 Git 或空清单。只在需要时计算，不监听业务源码。

**有效性。** 设计复核和授权前核对初始输入。授权后的预期变化由批次衔接，未解释的变化要求复查。测试前执行 `evidence recheck` 取得当前快照 ID，测试结束后 `test record` 带回该 ID，服务复算同一范围的快照，记录运行 ID、批次、工作项、命令与脱敏参数、项目相对工作目录、运行者、时间、退出码、日志引用和摘要。受控输入变化或日志无法核验时结果不可用于放行，忽略的非输入缓存不影响结论。服务记录来源，不把自报结果视为独立证明。

待验收、阶段二、`evidence recheck` 和归档前按需重算并比对最终输入。按计划逐项匹配针对最终输入的有效成功记录，缺项、取消、超时、跳过和部分通过均不算通过。纯文档任务须说明无需测试的理由。相关目标、正式正文、受控输入或阻塞讨论变化使相应结论失效，返回原因并要求重测或复核。

## 8. 通用 Agent 与 Codex 集成

### 8.1 三层适配与能力发现

1. **通用底座。** CLI 提供 `--json` 输出和标准输入。顶层 `skills/` 按 [Agent Skills 规范](https://agentskills.io)维护同一份操作说明。能执行 CLI 即可开始工作，未自动发现 Skill 时可直接读取说明或使用命令帮助。
2. **MCP 增强。** 将同一业务操作映射到 stdio 工具，复用请求、校验和错误码，不要求同时具备 Shell。没有源码访问能力时只处理图谱并报告核验缺口。
3. **宿主增强。** `setup` 管理安装差异。`AgentHandoffAdapter` 仅将同一任务预览渲染为通用文本或宿主入口，M6 可另接内嵌会话。宿主 SDK、模板与连接状态均留在适配层。

```typescript
type AgentCapabilities = {
  shell: boolean
  mcp: string[]
  skillDiscovery: boolean
  sessionIdentity: "host" | "unknown"
  deepLink: boolean
  embeddedSession: boolean
}
```

这份描述仅供当前调用方选路。宿主或执行 Skill 的 Agent 根据可执行的 CLI 及其版本、当前挂载的工具列表、已发现的技能、可靠的宿主会话信息和实际可用的交接入口填充。`shell` 表示能运行本项目 CLI，`mcp` 仅列可用工具名。看板只知道本地服务和已连接适配器的能力，无法探测外部会话的部分按不可用或未知处理。连接变化后重新发现，不持久化能力，不从安装目标推导权限。

按操作选择已挂载且兼容的 MCP 工具，否则选可用的等价 CLI。两者均不可用时展示可复制文本，允许分析可读源码和正式图，明确候选讨论与程序校验均未核实。权限拒绝、冲突、校验失败不能换通道重试。写入结果未知时先按原 `operationId` 查结果。

**安装目标。** `arch-model setup <codex|claude|cursor|vscode|generic> [--project]` 的参数枚举、帮助、模板选择及安装测试共用一份目标清单。以下是拟支持的项目级配置，按宿主版本验证可用性。

| 目标宿主 | `arch-model setup <target>` 写入或合并的内容 | 交接增强能力 |
| --- | --- | --- |
| `codex` | `.agents/skills/arch-*/SKILL.md`（可选附 `agents/openai.yaml` 声明 MCP 依赖）+ `.codex/config.toml` 的 `[mcp_servers.arch_model]` 表（或引导 `codex mcp add`） | 可选 `$arch-*` 技能前缀模板、`codex://new?path=...&prompt=...` 深度链接，M6 对接 Codex App Server |
| `claude` | `.claude/skills/arch-*/SKILL.md` + 项目 `.mcp.json` 的 `mcpServers.arch_model` | 支持 `/arch-*` 或自然语言触发模板 |
| `cursor` | `.agents/skills/` 与 `.cursor/mcp.json` 的 `mcpServers.arch_model` | 可用时打开编辑器并复制任务包 |
| `vscode` | `.agents/skills/` 与 `.vscode/mcp.json` 的 `servers.arch_model`，显式指定 `type: "stdio"` | 按实际扩展能力提供入口，否则复制任务包 |
| `generic` | `.agents/skills/arch-*/SKILL.md` + `AGENTS.md` CLI 调用约定片段 | 复制工具无关的标准任务指令包 |

项目级配置只在用户显式执行 `setup` 并预览变更确认后合并写入，保留已有 TOML/JSON 配置项，绝不覆盖其他 MCP 服务、指令或凭据。卸载只移除 `arch-model` 管理的条目，完整保留业务仓库中的 `.arch/` 架构数据。Codex 配置与 MCP 协议参见 [OpenAI Codex 文档](https://developers.openai.com/codex) 与 [MCP 规范](https://modelcontextprotocol.io)。

### 8.2 三套 Skill 的通用执行约定

| Skill | 输入与主要步骤 | 产出和停止条件 |
| --- | --- | --- |
| `arch-modeling` | 识别业务域和源码入口，抽查调用路径与测试，先建立上下文、领域和流程图，再按需补充实现约束 | 现状建模写正式图，尚未实现的变化写候选。改动后运行对应校验，报告未覆盖范围和失败项 |
| `arch-evolve` | 确认范围、基线和允许调整的需求，读取现状和讨论，结合源码提出候选及复杂度账本 | 推演期间只在正式图上追加获准的诊断批注。按对应门禁档位获人工批准并持有效授权后实施，不能自行批准、放行任务或归档 |
| `arch-review` | 核对设计或实现，按档位列出问题和核验缺口 | 默认只读报告，严格档独立复核按第 7.7 节提交阶段结论 |

三套 Skill 都从第 8.1 节的能力判断开始。先读取绑定根和当前版本，按第 9 节调用同义操作。无需 DSH、看板交接或宿主专有指令。

**读写约定。** 三套 Skill 都要求通过服务修改图谱和讨论。候选读取使用 `arch_get_diagram` 或 `arch-model diagram get --proposal`，不得直接读写 `.arch/.evolve/` 的内部文件。严格档独立性判定见下节。

### 8.3 统一请求与会话边界

```typescript
type OperationContext = {
  operationId: string
  expectedRevision?: string | null
  expectedSourceRevision?: string
  expectedThreadDigest?: string
  proposalRevision?: string
  stateRevision?: string
  taskId?: string
  authorizationId?: string
  batchId?: string
}
```

这是各写入共用的字段集合。服务从连接补充 `archRootId`、调用来源与可用身份信息，按动作强制第 5.4 节所需版本，回复或处置已有讨论另校验 `expectedThreadDigest`。请求体另带资源、意图和内容。新建、回复、修改草案或执行已授权实施均可直接从 CLI 或 MCP 发起。只有从看板领取的任务才带 `taskId` 并追加第 8.4 节检查。实施必须指定 `proposalId` 和有效 `authorizationId`，严格档批次内操作再带 `batchId`。传入过期任务不得删掉任务字段自动重试。通道、任务号及能力声明均不授予权限。

MCP 遵循 [stdio 传输约定](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)，标准输出只写 JSON-RPC，诊断走标准错误，后台服务管道按第 4.2 节隔离。`arch_get_status` 返回根、项目目录、协议版本、服务支持的操作和当前适配器的 `mcpInstanceId`。服务能力与调用方能力分别报告。MCP 不注册第 9 节人工动作，CLI 人工命令须在交互式 TTY 展示影响并确认，禁止 `--yes`、管道或 `--json` 替代确认。草案工具只能提出删除意图，正式删除由人确认。

**会话独立性。** `mcpInstanceId` 每个适配进程生成一次，仅用于排查共享进程和重连。CLI 的 `--session-tag` 由调用者自报，仅用于提示。两者都不能证明会话相同或不同。仅当宿主适配器能提供稳定、可比较的 `(host, hostSessionId)` 时才采用该身份，命名空间含宿主实例范围。严格档在草案写入和批次执行时记录参与者来源，缺失的历史来源按未知处理。设计复核对照设计参与者，实施复核对照实际实施参与者，按以下顺序判定。

| 比较结果 | 严格档提交复核时的处理 |
| --- | --- |
| 任一可靠身份相同 | 拒绝自审，切换 Skill 或重启 MCP 不改变结论 |
| 全部可靠且在可比较的命名空间内不同 | 可提交，仍校验阶段、范围和输入 |
| 身份缺失、不可比或仅有进程及自报标签 | 显示独立性未知。用户通过看板或交互式 CLI 核实并确认本次复核，无法核实则保持阻塞 |

未知身份的报告可先作为待确认结果提交。人工确认绑定方案、阶段、参与者、报告及输入版本，变化后失效，不可覆盖已知同会话的拒绝。确认后才应用放行或关闭结果。默认档只提示身份信息，不要求登记会话或执行该确认。

### 8.4 从看板交接给 Agent

看板生成可编辑的通用任务预览和结构化上下文，可复制到任意 Coding Agent 会话，或按所选宿主模板渲染快捷入口。示例为只读任务，版本值只作示意。

```json
{
  "taskId": "task-81",
  "archRootId": "root-42",
  "projectRoot": "E:/github/MyGame",
  "governance": "standard",
  "mode": "read-only",
  "proposalId": "battle-kernel",
  "proposalRevision": "p-28",
  "targetDigest": "target-v3",
  "stateRevision": "s-10",
  "diagrams": [{
    "path": "battle/domain.mmd",
    "revision": "rev-12",
    "nodeIds": ["Attack", "Skill"],
    "reviews": [{
      "ownerProposalId": null,
      "id": "r-8f3k2a",
      "threadDigest": "discussion-v5"
    }]
  }]
}
```

任务模式可选 `read-only`、`design`、`implement`、`review`。正式视图显式传 `proposalId: null`，无方案时省略目标版本。一个任务绑定一个视图，跨图选择键包含建模根、方案、路径和节点。切换视图时分组保存或清空旧选择。交接 `taskId` 是一次派工的标识，独立于清单和复核记录中长期保留的 `impl` 工作项 ID。实施任务还要绑定 `authorizationId`、世代、允许的任务和路径，严格档登记批次后再绑定批次 ID。

```text
请按 arch-review 技能只读核对任务 task-81（Codex 模板可渲染为 $arch-review）。
先通过 MCP（arch_task_get / arch_task_check）或等价 CLI 读取并校验任务上下文，再核实两个伤害入口和关联讨论。
请返回源码位置、设计风险及待决事项，不修改任何文件。
```

任务记录保存在 `<userStateDir>/tasks/<archRootId>/`，提交前和执行前都核对标识、过期时间、文件版本、视图、目标及线程摘要。执行写入时在服务端再次核对。任务 ID 只是查询键，不能充当权限凭据。版本不符、节点消失、讨论 ID 被复用、授权被撤销或物理建模根失效时返回 `TASK_STALE`，显示差异并重新生成预览。成功写入按已登记操作返回后继版本，外部变化不能自动合并到任务。撤销、替换和严格档批次关闭使关联任务失效。URL 仅预填简短任务说明与任务 ID，完整批注、源码和令牌不进入链接。

当用户选择 Codex 宿主模板时，桌面端可选使用 `codex://new?path=<编码后的绝对目录>&prompt=<编码后的任务>` 预填新会话（不自动发送，也不代表现有会话已收到任务）；其他宿主默认复制通用任务文本或使用对应编辑器 URI。页面应显示“已复制”或“已请求打开”。剪贴板拒绝时提供可选中的原文，不能提示复制成功。批准动作不得复用原看板自动提交改码任务的回调。

### 8.5 可选内嵌对话

M6 在独立适配层定义统一的 `EmbeddedAgentAdapter` 窄接口，对外提供启动、恢复、发送、中断、订阅和提交审批结果六种操作，浏览器只接收业务所需的精简事件，不暴露任意底层协议转发接口。

首个参考实现对接 [Codex App Server](https://developers.openai.com/codex)（双向 JSON-RPC），由服务端完成初始化、使用 `thread/start` 或经用户选择的 `thread/resume` 打开会话、通过 `turn/start` 提交任务并处理流式输出、工具进度、中断与命令审批；同时预留适配 ACP 或其他本地 Agent Server 的扩展口。会话绑定到 `archRootId` 与 `projectRoot` 并在恢复时复查。宿主的命令审批与架构方案批准相互独立。连接断开后先读取回合状态，不能盲目重发修改任务。首版和 M6 的最低验收均不依赖接管已有桌面端活跃会话的能力。

## 9. 服务接口与命令行

### 9.1 操作与权限矩阵

HTTP 路径均以 `/api/v1` 为前缀。图谱路径统一通过 Query（如 `GET /diagram?path=battle/domain.mmd`）或 JSON Body 传递，不在 URL 路径段中直接拼接含斜杠的 `.mmd` 路径。表中 `P` 代表 `/proposals/:id`，CLI 省略 `arch-model` 前缀，MCP 名称省略 `arch_` 前缀，同一行多个入口按业务含义对应，CLI 同组子命令沿用首项命令前缀。“人工”表示仅提供已认证同源看板（Cookie + CSRF）或交互式 TTY CLI 动作，MCP 物理不注册。所有客户端调用同一领域操作，不能通过更换入口改变权限。

| 领域操作 | HTTP | MCP | CLI | 约束 |
| --- | --- | --- | --- | --- |
| 状态、树 | GET /status、/tree | get_status、get_tree | status、tree | 返回工作区绑定、服务操作集、档位、版本和可用来源信息 |
| 正文、差异 | GET /diagram、/diff | get_diagram、get_diff | diagram get、diff | Query 指定视图、路径与比较基准，候选视图自动合并 `.reviews.json` 讨论 |
| 创建、更新 | PUT /diagram | diagram_write | diagram write | Body 含资源类型、意图、正文和预期版本，正式实施写入须持有效授权（`strict` 另须关联批次） |
| 正式图删除 | DELETE /diagram | 不开放 | diagram delete | 人工确认批准清单、删除预览、引用、批注处置及状态，服务执行可恢复删除 |
| 讨论查询 | GET /reviews | review_list | review list | 返回持有者、来源、线程版本与锚点 |
| 新增、回复、解决 | POST /reviews、/reviews/:id/replies、/reviews/:id/status | review_add、review_reply、review_resolve | review add、reply、resolve | 校验持有者与版本，严格档 `impl` 禁止直接解决，随阶段二结论关闭 |
| 重开、删除、清理 | POST /reviews/:id/reopen、DELETE /reviews/:id、POST /reviews/clear-resolved | 不开放 | review reopen、delete、clear-resolved | 人工（路由级隔离），未完成评审的证据不得随批注丢失 |
| 查询方案 | GET /proposals、P | proposal_list、proposal_get | proposal list、get | 返回门禁档位、阶段、阻塞原因、可用动作与审批版本 |
| 草案创建与修订 | PUT P | proposal_write | proposal write | 初次生成基线，后续校验每个图及方案版本 |
| 对比、进度 | GET P/diff、P/progress | proposal_diff、proposal_progress | proposal diff、status | 返回三方差异、批准清单及剩余差异、验收条件及严格档批次 |
| 正式、候选校验 | POST /checks | diagram_check、proposal_check | check、check --proposal | 按第 7.5～7.6 节报告覆盖与验收条件，`--all-proposals` 分别报告 |
| 基线预览、冲突处理 | GET P/rebase、POST P/rebase | proposal_rebase_preview 只读 | proposal rebase --preview、proposal rebase | 应用合并结果限人工，所有冲突有明确选择 |
| 边缘需求裁决 | POST P/decisions | 不开放 | proposal decide | 人工，按条记录决定、版本和理由 |
| 批准、撤销、授权、暂停、恢复授权 | POST P/actions | 不开放 | proposal approve [--lock-only] [--governance strict]、revoke、authorize、pause、resume | 人工。默认批准即授权，`--lock-only` 或严格档另行授权 |
| 替换、中止、放弃、归档 | POST P/actions | 不开放 | proposal replace、abort、discard、archive | 人工，必须指定唯一方案，禁止空 ID 批量清理 |
| 讨论迁移、处置 | POST /reviews/transfer | 不开放 | review transfer | 人工核对两个持有者的版本，保留引用和来源，关联的未完成工作项继续开放 |
| 旧格式预检与升级 | GET /migration、POST /migration | 不开放 | migrate --preview、migrate --apply | 人工确认范围、来源和备份，未知版本禁止写入 |
| 任务生成、读取、校验、撤销 | POST /tasks、GET /tasks/:id、POST /tasks/:id/check、POST /tasks/:id/revoke | task_get、task_check | task create、get、check、revoke | 仅看板交接使用，生成和撤销限人工，过期先重新预览 |
| 批次创建、完成、失败 | POST P/batches、POST P/batches/:batchId/result | batch_start、batch_complete、batch_fail | batch start、complete、fail | 仅严格档，开始时检查授权，失败重试创建新批次 |
| 测试证据 | POST P/test-runs、GET P/test-runs | test_record、test_list | test record、list | 仅严格档，按运行 ID 绑定测试前后快照，追加记录 |
| 复核与逐项放行 | POST P/evidence、GET P/evidence | evidence_submit、evidence_list | evidence submit、list | 仅严格档，按第 8.3 节判定独立性 |
| 核实未知会话 | POST P/actions | 不开放 | proposal confirm-review | 仅严格档，人工确认指定报告 |
| 证据复验 | POST P/evidence/recheck | evidence_recheck | evidence recheck | 仅严格档，重算受控输入并返回快照 ID，新结论另行提交 |
| 方案导出与导入 | POST P/export、POST /archives/:archiveId/export、POST /proposals/import | 不开放 | proposal export、import | 人工，明确活动方案或归档来源，导入为无授权新草案 |
| 恢复、清理 | GET /recovery、POST /recovery/:id/actions | 不开放 | recovery list、restore、purge | 人工，区分中断操作和 `<userStateDir>/archives/` 副本，清理仅限已核实归档 |
| 多宿主安装与诊断 | 不开放 | 不开放 | setup <target> [--project]、doctor | 按第 8.1 节五个目标生成帮助。安装由人工预览确认，诊断只读 |
| 操作结果、事件流 | GET /operations/:id、GET /events | operation_get | operation get | 按身份读取操作状态，SSE 仅供同源看板 |

首次建模限用户明确指定的初始化范围。现状纠错须说明源码依据，检查与活动目标的冲突。二者均不要求交接任务，不能用来提前写入未来设计或绕过活动目标授权。所有实施按第 7.6 节计算验收条件，归档始终由用户确认。

### 9.2 请求、响应与重试

正文资源用第 5.3 节的类型，正式视图中省略候选 ID，讨论请求用显式 `proposalId` 指定视图。第 8.3 节的请求上下文字段平铺在写请求中，不混入图内尾注。审批类操作必须携带 `proposalRevision`、`stateRevision`、动作与用户确认的影响摘要。替换另带新目标的预期版本。

**示例请求**　`POST /api/v1/reviews/r-8f3k2a/replies`（历史数字 ID 如 `r3` 同样通过该路径兼容），对正式图中的已有讨论追加回复。版本值仅作示意。

```json
{
  "operationId": "op-reply-83",
  "proposalId": null,
  "path": "battle/domain.mmd",
  "expectedRevision": "rev-12",
  "expectedThreadDigest": "discussion-v5",
  "message": "已核实两条入口的目标筛选逻辑。"
}
```

**冲突响应**　HTTP 409，原文件不变。客户端应重新读取最新讨论，再决定是否合并。

```json
{
  "ok": false,
  "error": {
    "code": "REVISION_CONFLICT",
    "message": "图谱已由其他编辑者更新。",
    "path": "battle/domain.mmd",
    "currentRevision": "rev-13"
  }
}
```

普通成功响应使用 `{ "ok": true, "value": ... }`。参数错误返回 400，未认证或权限不足返回 401 或 403，缺失对象返回 404，版本或状态冲突返回 409，候选元数据无效返回 422。校验正常执行但发现坏图时返回成功执行的结构化报告，报告中明确 `passed: false`。渲染器不可用与图本身无法渲染应分别报告。

### 9.3 CLI 使用草案

```powershell
# 初始化业务项目并打开看板
arch-model init
arch-model open --workspace E:\github\MyGame
arch-model serve

# 查询、评审和校验
arch-model tree --json
arch-model status
arch-model diff
arch-model review list --open
arch-model check
arch-model check --proposal battle-kernel
arch-model check --all-proposals

# 纯 CLI 建模，无需启动看板或创建任务
# diagram.json 含 operationId、正式图资源、正文、建模意图与 expectedRevision
Get-Content -Raw -Encoding utf8 diagram.json | arch-model diagram write --json

# standard 主流程。用户批准，实施者按实际进度更新，用户验收
arch-model proposal diff battle-kernel
arch-model proposal approve battle-kernel
# 实施请求另带方案、授权和当前版本，版本变化后重新读取
Get-Content -Raw -Encoding utf8 progress.json | arch-model diagram write --json
arch-model proposal status battle-kernel
arch-model proposal archive battle-kernel

# 另一种选择。仅锁目标，之后单独授权
arch-model proposal approve other-design --lock-only
arch-model proposal authorize other-design

# 环境诊断与宿主安装示例
arch-model doctor
arch-model setup codex --project
arch-model setup vscode --project
arch-model mcp
```

以上为独立命令示例，`serve` 和 `mcp` 是长驻入口，无须按顺序连续执行。所有机器调用支持 `--json`。MCP 的草案、图谱和批注写操作提供同义 CLI 子命令，结构化内容通过标准输入传递，避免在 shell 参数中拼接 Mermaid 文本。

退出码与 [CLI 使用说明](cli.md#退出码) 保持一致。

| 退出码 | 含义 |
| --- | --- |
| 0 | 命令成功。方案检查通过后仍须查看 `readyForArchive` 判断能否归档 |
| 1 | 已生成检查报告，校验失败或覆盖不完整。JSON 返回 `ok=true`、`value.passed=false` |
| 2 | 请求无效、权限不足、对象缺失或输入数据无效，包括 400、401、403、404、422。人工取消确认也返回 2 |
| 3 | 409 版本或状态冲突。导出路径已存在时返回 `OUTPUT_EXISTS` 并保留原文件 |
| 4 | 环境、锁支持、文件读写或服务异常 |

机器可读输出写到标准输出，诊断写到标准错误。人工动作需要真实交互式终端展示影响范围并确认，不能依靠 `--json` 或非交互式子进程绕过确认。

## 10. 数据保护与故障恢复

### 10.1 权限与输入

- **跨站安全边界（浏览器面）**：本地服务只绑定回环地址 `127.0.0.1`，严格校验 `Host` 与 `Origin`。浏览器通过启动时的一次性凭据换取受限会话（同源 `HttpOnly` Cookie），变更请求附带防跨站请求令牌（CSRF Token）。关闭任意跨域访问。SSE 走同源会话，不把长期凭据放入地址栏。
- **同机 Agent。** 共享操作系统账号时，MCP 工具裁剪、人工 CLI 的 TTY 确认和第 8.3 节的独立性判定用于减少误操作。它们不构成同账号进程之间的安全隔离，也不能证明终端操作者一定是人。确认绑定具体动作和预览版本。
- 文件入口只接收绑定物理根内的规范相对路径。拒绝越界、盘符、UNC 路径、符号链接、目录联接及保留设备名。新建文件验证最近实际存在的父目录，替换前复查。Mermaid 链接先按静态提取与导航规则解析，再做根范围检查。
- 批注和图内文本作为不受信任的数据展示，不能触发命令、批准、工具调用或自动跳转。交给 Coding Agent 时明确区分用户任务与引用的图谱内容。禁止将项目自带脚本直接当作安装或测试命令自动运行。
- 限制请求大小、单图渲染时长、并发 Worker 数量及 YAML 结构规模。终止超时 Worker 后允许继续检查其他图。默认不记录源码全文、批注正文、令牌或完整任务 URL。

### 10.2 中断与恢复

| 故障 | 预期行为 |
| --- | --- |
| 双击批准或网络重试 | 按根、操作主体、操作 ID 与业务输入摘要识别重复请求，进程号不参与幂等键。同 ID 不同内容拒绝，重试仍校验结果访问权限 |
| 多文件变更中断 | 写入前在 `<userStateDir>/runtime/<archRootId>/` 记录操作清单、旧版本、预期新版本和恢复副本。重启时对照实际文件，能确定归属才继续或回滚。出现第三方修改则暂停并列出冲突 |
| 服务进程强杀或崩溃 | OS 内核自动释放 `writer.lock` 文件句柄锁；新实例获锁接管后自动检查在途 WAL 日志并恢复或标记冲突，不会发生锁文件永久死锁 |
| 已批准状态与生命周期记录不一致 | 标记“需要恢复”，只允许读取和恢复，不能静默降回草案或继续实施 |
| 候选元数据损坏 | 单独列出错误及相关路径，健康方案和正式图继续只读展示。按下节判断能否批准，禁止直接跳过异常候选 |
| Git 切换分支、变基或工作树变化 | 刷新基线和所有依赖的差异，按需复核目标与受控源码证据适用性，不自动丢弃本地方案 |
| 归档空间不足或复制失败 | 保留活动目录和原状态，显示失败阶段，允许在问题解决后重试 |
| 监听事件丢失或客户端断线 | 重连后重新扫描并发送快照，用户可手动刷新，提交前始终复查磁盘版本 |
| Agent 宿主或 MCP 不可用 | 看板、文件读写和离线校验继续可用，交接降级为复制通用任务包，并可直接使用等价 CLI 校验，明确未自动发送 |

多文件操作只承诺可恢复。服务先持久化准备记录和恢复副本，逐项提交，核验最终状态后写入提交标记与幂等结果，最后再发布快照。读者在提交前使用上一份完整快照。重启时遇到无提交标记的变更，按各项新旧摘要对照，全部符合预期才补全或回滚。替换、中止和归档同样使用此协议。不能把单个文件重命名等同于跨目录事务。

### 10.3 异常隔离与恢复入口

枚举候选时每个目录单独返回摘要或诊断，正式图读取错误与候选损坏分别报告。先检查格式版本、状态与在途日志，再允许状态变更。纯查询不得自动建立基线或修复文件。

| 已知事实 | 可读范围 | 权限与恢复 |
| --- | --- | --- |
| 未批准草案正文损坏，记录完整且无未决事务 | 正式图、其他方案、受损项诊断 | 隔离该草案，不阻塞健康目标审批 |
| 已批准方案损坏或授权信息不一致 | 保留正式图和健康方案只读视图 | 停止实施与新批准，核对历史快照并由用户选择恢复 |
| 未知版本、状态无法确定、生命周期文件损坏、多个活动目标 | 仅展示可信数据和诊断 | 视为可能存在活动目标，禁止批准、替换、归档和实施。用户从恢复入口核对，不推断为草案 |
| 恢复发现第三方修改 | 显示旧版、事务预期版本与实际版本 | 先保存现场，再由用户决定逐项合并或终止恢复，禁止覆盖第三方内容 |

`recovery list` 应区分丢失、损坏、未知版本、待确认旧基线和中断写入。`restore` 默认只生成恢复预览，用户确认具体版本后执行，无法证明授权有效时恢复到暂停状态。恢复完成后重新扫描所有候选并检查唯一活动目标，旧任务仍失效。运行态日志和恢复副本位于 `<userStateDir>/runtime/<archRootId>/`，归档位于 `<userStateDir>/archives/<archRootId>/`，二者按平台用户目录权限分开管理。

### 10.4 导出、导入和归档

归档键为 `(archRootId, proposalId, archiveId)`，目录为 `<userStateDir>/archives/<archRootId>/<proposalId>-<archiveId>/`。保存版本清单、基线、目标、最终正式图清单、讨论与删除处置、裁决、验收报告和用户确认。可用时附 Git `HEAD`，严格档另附源码摘要清单、批次、测试及复核记录。默认档不要求生成证据目录。归档不包含业务源码全文。

先写归档副本并核验清单及逐文件摘要，再按第 10.2 节提交终态，仅移除 `.arch/.evolve/<proposalId>/`。兄弟草案及其他文件保持原样，禁止递归清空 `.evolve/`。失败时保留活动数据，恢复按归档键幂等处理。

跨机器或跨 Worktree 共享时，用 `arch-model proposal export <id> -o <file>` 导出活动方案，或用 `arch-model proposal export --archive <archiveId> -o <file>` 导出当前根的归档方案。预览列出范围、文件与讨论等信息。共享包包含方案元数据、原始基线、显式覆盖、候选讨论、裁决、复核摘要及逐文件摘要。会话、授权和运行日志留在本机。

两种导出共用同一检查。图中文字、摘要和讨论中的小写 `/users/profile` 与带 HTTP 方法的无扩展名多段路由（如 `GET /home/feed/latest`）原样保留。时序消息和图中标签也可使用 `/home/feed` 等短路径。摘要和讨论中，`/home/` 等本机目录开头的路径需要写明 HTTP 方法才能按路由识别。检查继续覆盖查询参数和同行文本，识别到 `/Users/` 等本机路径、盘符、UNC 路径或凭据时返回 `422 SENSITIVE_DATA`，不静默改写内容。路径与路由可能同形，共享前仍需人工核对。

导入先在隔离位置校验包版本、路径、大小、摘要、链接与名称冲突。预览与当前工作区的三方差异。人工确认后使用新方案 ID 导入草案，重建当前环境的依赖，历史结论只供参考。源数据不全时只能查看或补齐，不恢复旧权限。物理清理须另行展示受影响版本并确认，禁止清理活动数据或恢复事务仍依赖的副本。

## 11. 迁移计划与交付验收

### 11.1 存量工程接入

1. **冻结兼容样例。** 从基线的 18 个测试文件中提取不依赖 DSH 的输入和预期输出。为不同图种、历史批注、稀疏候选、批准和收敛状态准备样例，包含中文路径、CRLF、重名及缺失文件。基线仓库未随附业务项目的完整 `.arch/`，不能把 README 截图当作可执行样例。
2. **先读后写。** 首次打开只扫描，不自动改写格式。显示建模根、未解决的 `impl`、非标准尾注、损坏元数据、活动方案及无基线的已批准目标。不能从 `impl` 单独推断哪些正式图领先于实际代码。
3. **澄清正式图的含义。** 对旧流程中已经写入正式图的未来设计，先导出原样副本。结合源码和历史逐项确认，明确属于目标的部分迁入候选，已实现部分保留在正式图。找不到可靠现状时标记待核实，不自动从 HEAD 覆盖用户文件。
4. **按格式识别历史数据。** 对没有新版清单的候选，结合历史与人工确认区分仅批注、覆盖和删除，不能根据当前正文相同与否推断意图。对继承讨论记录原始来源，分叉回复保留为派生线程。无可靠历史时显示待确认差异，不用当前正式图填充假基线。读取旧版 `approved` 和 `converging` 时保留原阶段，缺失目标摘要、明确范围或授权时阻止继续。多个活动目标交给恢复入口处理。
5. **显式升级和回退。** 安装前后导出差异，保留完整目录及隐藏候选的备份。遇到未知版本只读打开，禁止自动丢弃未知字段。需要退回 DSH 时先停止独立服务，保全升级后的修改，在副本中恢复旧格式并验证，避免两个写入端同时运行。

### 11.2 里程碑与工作量

| 阶段 | 前置依赖与实施内容 | 阶段退出条件 |
| --- | --- | --- |
| M0 领域契约与可行性 | 明确资源、版本、能力、分档规则和旧格式样本。用最小安装包验证第 3.3 节运行时和第 4.2 节平台锁 | 三平台无需本地编译即可验证锁竞争、强杀接管、管道隔离和 Worker 加载。明确 A01～A42 预期与受支持组合 |
| M1 独立核心 | 基于 M0 建立自包含构建、Core、合约和离线校验。先实现跨平台 `<userStateDir>`、OS 文件句柄排他锁、事务恢复、Core 静态链接提取器、短随机批注 ID、尾注词法边界、正文归一、草案读写、三方比较与范围校验 | 干净检出后不引用上级工程，无 DSH 时可在测试夹具中完成查询、批注、草案和冲突检查。CLI 离线入口只读，锁定依赖可加载，运行时越界有明确诊断 |
| M2 本地服务与看板 | 对接 M1 写队列与服务发现，实施浏览器会话认证、拆分后的 HTTP 路由、CLI 写入、SSE、浏览器交互和 Git 降级 | 看板可独立打开，正式图和草案读写一致，两种链接均能实际下钻，断线、重启、同根竞争、进程强杀锁释放及读取异常通过验证 |
| M3 通用 Agent 集成 | 通用 Skill、按操作选择 MCP 或 CLI、进程与会话来源、可选看板交接、第 8.1 节全部五种安装目标 | 纯 CLI 无交接任务可建模、回复、提交并校验候选。逐个验证安装预览、合并与卸载。未实现的操作不对外声明 |
| M4 演进闭环 | 先打通默认档批准、实施、自动判断待验收与人工归档，再增加严格档复核、批次和测试，验证两档的导入导出及恢复 | 默认档不依赖严格档数据。贯穿示例及 A01～A42 在首版目标环境通过 |
| M5 分发与稳定性 | 实际安装包、预编译锁、外置 jsdom、离线资源、升级卸载和故障注入 | 逐平台复验第 3.3 节各支持分支的版本边界、无编译工具安装、真实 Worker 渲染、锁不可用降级及升级数据保留 |
| M6 可选内嵌会话 | 实现通用 `EmbeddedAgentAdapter` 并首个对接 Codex App Server，处理事件、中断、审批与恢复 | 只管理用户选定的会话，断线不重复派工，关闭后独立能力可用 |

原先 14～24 人日的首版估算没有覆盖 M0、三方合并、证据持久化和多进程恢复，撤回其作为排期依据。M0 按每项验收场景拆分开发与测试任务，M1 用实际迁移比例、Windows 并发写入、Worker 打包和中断恢复原型校准。M2 完成后以工作区集成结果复估 M3～M4。分别列出开发、测试、跨平台和可选会话成本，不能靠把冲突处理或恢复验证推迟到 M5 来满足首版排期。

### 11.3 分层验证

| 层次 | 优先迁移的基线用例 | 新增覆盖 |
| --- | --- | --- |
| 单元与文件格式 | [批注 DTO](../tests/dto-review.spec.ts)、[看板状态](../tests/board-state.spec.ts)、[跨图选择](../tests/selection-context.spec.ts) | 保留未知内容、重复 ID、孤立锚点、仅连线变化和换行归一 |
| 工作区与领域服务 | [批注台账](../tests/review-ledger.spec.ts)、[候选切片](../tests/proposal-slices.spec.ts)、[图谱校验](../tests/diagram-validation.spec.ts) | 去除 Cordis 测试夹具，验证有效目标树、批准快照、删除收敛和归档恢复 |
| 通信与监听 | [请求边界](../tests/request-boundary.spec.ts)、[视图流](../tests/view-stream.spec.ts)、[真实监听](../tests/watch-real.spec.ts) | 同一输入经 HTTP、MCP、CLI 返回一致结果，断线恢复、权限隔离、旧帧丢弃 |
| 浏览器与分发 | [UI 交互](../tests/ui-interactions.spec.tsx)、[客户端协议](../tests/ui-wire-client.spec.ts) | Playwright 操作完整页面，从安装包启动，确认离线资源、真实 SVG 布局与中文路径 |
**旧测试的处置规则**

| 处置 | 基线行为 | 新的断言 |
| --- | --- | --- |
| 保留 | 支持旧尾注解析、严格候选写入不回退、超时后可继续渲染、目录导航 | 复用输入与业务预期，替换 DSH 装配夹具 |
| 重写 | [首次批注复制整个图](../tests/review-ledger.spec.ts#L225) | 新建候选讨论记录，无正文副本，正式讨论仍可追踪 |
| 重写 | [丢弃未知字段](../tests/proposal-slices.spec.ts#L273)、[状态读取补写](../src/proposal-lifecycle.ts#L294) | 可识别版本保留扩展字段，未知版本只读，缺失、损坏分别报告。打开前后文件集合与逐文件字节相同 |
| 重写 | [坏元数据使正式树查询失败](../tests/view-query.spec.ts#L405) | 部分失败时仍返回健康视图，状态不明则阻止新批准 |
| 重写 | [批准清理兄弟方案](../tests/arch-model.spec.ts#L1374)、[部分批准失败](../tests/proposal-slices.spec.ts#L479) | 保留兄弟草案，按档位合并或拆分批准和授权，事务可恢复，差异归零不直接归档 |
| 新增 | 旧代码没有独立的目标清单、双阶段证据或根级排他写锁 | 增加三方比较、服务并发、生命周期非法转换和证据过期测试 |

### 11.4 首版端到端验收清单

以下为交付时需要运行的场景，当前设计文档不代表这些测试已经通过。

| 编号 | 操作与故障输入 | 必须观察到的结果 |
| --- | --- | --- |
| A01 | 在没有 DSH、Coding Agent 和 Git 历史的样例目录打开看板 | 可查看已有图、下钻、批注及校验，Git 与交接入口说明不可用原因 |
| A02 | 在空工作区初始化，要求 Coding Agent（以 Codex 及纯 CLI 模式验证）只分析战斗域 | 新建现状图并报告校验范围，业务源码未改变，不在范围外生成无关图 |
| A03 | 用户新增多节点批注，Agent 回复，用户重新打开看板 | 讨论串顺序、短随机 ID（及兼容历史 ID）与锚点一致，父目录计数正确，纯批注不触发正文差异 |
| A04 | 两个客户端从同一版本编辑，一方先保存回复 | 第二次写入被拒绝，第一份回复仍在，重新读取后能合并 |
| A05 | 同一正式图建立两个候选，向其中一个继承图写批注 | 只在该候选 `.reviews.json` 生成讨论记录，不复制正文；通过服务查询合并展示。候选失效时写入失败，正式图与另一候选保持原样 |
| A06 | 删除一张仍被继承图引用的目标，另一个候选包含语法错误 | Core 静态链接提取与离线校验分别报告失效跳转和解析失败，正式图校验结果不受混淆 |
| A07 | 仅反转一条边，再只修改一个批注 | 前者显示正文差异，后者只刷新讨论，不能依据节点计数误判收敛 |
| A08 | 人工批准方案 A 后重启服务，再从磁盘改动 A 的目标正文 | 方案 B 和正式图均保留，检测到 A 已漂移，旧批准不能继续作为归档依据 |
| A09 | 严格档分批更新正式图，最后一张与目标相同，但已登记测试失败或受控源码又发生变化 | 显示图谱差异为零，终审仍阻塞；测试自身生成的被 `.gitignore` 忽略缓存不误报 `unverified`。重新验证并人工确认后才能归档 |
| A10 | 在批量写入和归档复制中间分别终止服务 | 重启后 OS 文件句柄锁已释放，新实例能恢复或明确列出冲突，原始文件和最后一个有效副本仍可取得 |
| A11 | 同时打开两个 Worktree，在页面切换候选时故意延迟旧响应 | 服务和草案互不串用，旧响应不能改写新视图，错误路径和未授权写入被拒绝 |
| A12 | MCP 断开、桌面深度链接不可用，随后恢复连接 | 可复制通用任务包并通过等价 CLI（`--json`）完成读写与校验，后台自举不污染 MCP stdout，重连后读取最新状态且不重复实施 |
| A13 | 仅添加候选批注后，正式图从 V1 变为 V2，并解决原讨论 | 候选继承 V2，原讨论只计一次，新增讨论独立保留，不能把 V1 作为回滚目标 |
| A14 | 作用域只有 battle，却删除 inventory 下的图，或旧方案范围为空 | 阻止越界和范围未确认的批准，扩展范围需重新设计复核 |
| A15 | 以 `approve --lock-only`（或 `strict` 分步未授权态）锁定目标后，外部更新正式图或切换分支 | 只提示基线变化，不登记批次，不派工，未授权写入与旧任务均被拒绝 |
| A16 | 修改批准目标正文、关键裁决或删除清单 | 旧批准失效，需修订并完成新一轮复核。纯回复不改变目标摘要 |
| A17 | 保留历史数字 ID（如 `r3`）或使用兼容短 ID（如 `r-8f3k2a`），删除旧讨论后出现同编号新讨论，或切换方案后提交旧任务 | 持有者四元组或 `threadDigest` 不一致时返回 `TASK_STALE`，不回复到新问题 |
| A18 | CRLF 图新增首条及删除末条批注，另含普通 `%% @author` 注释，再与 LF 版本比较 | Git、候选、批准目标和收敛使用同一正文摘要，普通 `%%` 注释原样保留不误报错，文件写入版本能识别批注变化 |
| A19 | 同时校验存在及不存在的图，另测删除最后一张图 | 混合请求列出缺失且不能通过，空目标需专门的删除验收 |
| A20 | Monorepo 父目录和子项目目录同时连入同一物理 `.arch/`，另模拟强杀写服务进程后重启 | 复用唯一写服务并统一锚定 `dirname(archRoot)` 坐标系，快照、工作目录和交接均使用同一项目相对路径，拒绝越界，不混入兄弟项目也不破坏已有任务与证据；进程强杀后 OS 文件句柄锁自动释放，新实例可正常接管恢复 |
| A21 | 已批准方案元数据损坏，另有健康草案 | 正式图仍可读，状态不明时不能再批准，恢复后核对唯一目标 |
| A22 | 严格档终审后重复改写同一脏文件，新增未忽略文件、删除输入，再模拟无关提交 | 内容变化即使 Git 状态码不变也使相应证据过期。单独改变 HEAD 不误报 |
| A23 | 首次打开存在扩展字段、旧副本和损坏记录的工作区 | 不写盘，保留未知数据与历史数字 ID，待人工确认基线，升级失败可恢复 |
| A24 | 实施中发现设计错误，分别演练暂停、替换和中止 | 保留实际成果与历史记录，旧授权失效，新目标按用户确认的批准选项授权，不自动派工 |
| A25 | 通过正式图读写入口指定候选或内部保留目录 | 统一资源校验拒绝请求，候选、正式和内部记录均不变 |
| A26 | 多文件写入中断后，由外部修改其中一个文件 | 恢复流程保持暂停，展示冲突，保留第三方修改与原始副本 |

**首版补充场景**　M4 还要覆盖以下组合，防止只验证正常路径。

| 编号 | 场景与通过条件 |
| --- | --- |
| A27 | 草案期间同一正文两侧并行修改。显示三方差异，保留旧基线，合并确认期间再变更时拒绝过期提交 |
| A28 | 严格档漏放行一项 `impl`、可靠身份相同或仅部分测试通过均被拦截。普通解决接口不能提前关闭 `impl`。默认档可一次批准授权 |
| A29 | 含中文及空格的路径被暂存、再次修改、重命名和删除，另模拟 Git 命令失败。展示两个状态和删除历史，故障不显示无变化 |
| A30 | 对相同输入通过 HTTP、MCP 和 CLI 读写，模拟断线重试。授权范围内结果一致；MCP 不注册人工动作，非交互式子进程调用 CLI 人工命令（如 `approve`、`archive`）被 TTY 门禁拒绝 |
| A31 | 同时存在活动目标和兄弟草案。归档复制失败时两者均保留，成功后用户目录中副本可核验，仅移除目标目录，兄弟草案逐字节不变。按归档 ID 导出到另一 Worktree，合法导入生成无授权草案，重名或摘要不符不覆盖，历史证据不授予权限 |
| A32 | 全项目存在无关坏图，变更涉及跨域引用。健康报告列出坏图，局部验收仅因真正受影响的依赖或覆盖不完整而阻塞 |
| A33 | 分别模拟仅 CLI、仅 MCP、MCP 缺单个工具、两者都无、未发现 Skill、无深度链接。逐动作选择可用入口，无接口只展示文本和核验缺口。权限拒绝不换通道重试 |
| A34 | 默认档不建交接任务、批次和证据目录，分两次实施后可验收。未报告测试不显示通过。另录已知失败，未处置时阻止归档，补充对应复跑通过结果并解决后解除阻塞 |
| A35 | 配置缺省、项目严格而草案申请降档、批准时升档、预览后改配置和批准后改默认值。依次验证默认档、拒绝降档、补齐严格复核、过期预览拒绝和已批准档位冻结 |
| A36 | 两个可靠会话共用 MCP 进程、同一会话重启进程、仅 CLI 标签、身份命名空间不可比。分别判为不同、相同、未知、未知。严格档未知须人工核实，报告变化后重确，默认档不阻塞 |
| A37 | CLI 与 MCP 不带 `taskId` 各自完成建模、回复、草案和已授权实施。缺必要版本、缺授权或显式传入过期任务均失败，不能自动去除任务上下文重放 |
| A38 | 对照 Git 与无 Git 项目。忽略的非输入缓存不影响快照，已跟踪且匹配忽略规则的输入、显式指定的忽略文件和测试期间改写的输入均可检出。Git 故障不得视为空范围 |
| A39 | 注入随机 ID 碰撞，验证八位新号重抽、耗尽无写入、六至十二位及数字旧号原样往返。迁入同号讨论只调整迁入项及其引用，保留来源 |
| A40 | 在流程、类、时序、状态图中分别验证原生链接与注释指令。浏览器鼠标和键盘可下钻、返回、保留候选。缺图元有列表，重复冲突、坏锚点和已删除目标与 CLI 报告一致 |
| A41 | 对第 8.1 节清单逐一比较帮助、参数解析、模板与生成文件。区分 Cursor 和 VS Code 的配置键。重复安装无重复项，卸载保留非托管配置，未知目标不写盘 |
| A42 | 默认档最后一次写入后无需结束命令即可待验收。丢失通知、手动校验、重启和刷新均能重算，查询不改文件。验收预览后插入阻塞讨论或改图，旧归档请求失败 |

## 12. 审查修订对照与参考资料

### 12.1 审查修订与验证索引（R01～R42）

下表用于逐项复审设计覆盖情况。验收编号指将来的实现测试，不表示当前项目已经具备对应能力。

| 审查项 | 设计决策与所在章节 | 验收依据 |
| --- | --- | --- |
| R01 | 第 5.2、7.3 节区分正文覆盖与候选本地讨论（`.reviews.json`） | A05、A13 |
| R02 | 第 7.2 节分离读取、变更、复核和源码范围，批准后固定清单 | A14、A32 |
| R03 | 第 7.6 节支持批准锁定与实施授权分离（`--lock-only` / `strict`），外部变化不授予权限 | A15、A16 |
| R04 | 第 7.7～7.8 节严格档实施证据与最终受控输入绑定 | A09、A22、A28 |
| R05 | 第 5.3、9.1 节按资源类型隔离文件，统一删除入口 | A25、A30 |
| R06 | 第 7.6 节补齐暂停、失败、恢复、替换、中止和重审 | A16、A24 |
| R07 | 第 7.4 节持久化基线并执行三方比较 | A13、A27 |
| R08 | 第 8.4 节通用任务交接携带建模根、版本及讨论摘要 | A17、A30 |
| R09 | 第 5.2 节永久短随机 ID、持有者、派生关系和去重 | A03、A13、A17 |
| R10 | 第 7.7 节严格档独立设计放行与实现终审 | A09、A28 |
| R11 | 第 4 节根级排他锁及无根初始化协调 | A11、A20 |
| R12 | 第 10.3 节分离可读性与活动状态确定性 | A21、A23 |
| R13 | 第 7.5 节校验覆盖、空目标和健康检查分开 | A06、A19、A32 |
| R14 | 第 9.1 节统一操作、适配器和权限矩阵 | A12、A25、A30、A31 |
| R15 | 第 5.4 节正文归一与文件版本分离 | A18 |
| R16 | 第 6.3 节明确 Git 基线、索引与工作树状态 | A01、A07、A29 |
| R17 | 第 6.4 节监听 `.arch/` 与 Git 状态，关键动作按需复查受控源码 | A11、A15、A22 |
| R18 | 第 11.1、11.3 节只读迁移与旧测试替换清单 | A21、A23、A26 |
| R19 | 第 11.2 节增加 M0，明确阶段依赖与重估依据 | M0～M4 退出条件、A01～A42 |
| R20 | 第 3.2、8.1、9.1 节统一三层适配、顶层 `skills/` 和多宿主安装 | A01、A02、A12、A41 |
| R21 | 第 7.7、8.3、10.1 节限定 MCP 工具、人工 CLI 确认和复核来源判定 | A28、A30、A36 |
| R22 | 第 7.6～7.7、9.3 节确立 `standard` / `strict` 分级门禁与默认批准即授权（保留 `--lock-only` 分步授权） | A15、A28 |
| R23 | 第 6.4、7.8 节仅在严格档按需计算受控输入的内容摘要 | A09、A22、A38 |
| R24 | 第 4.2、8.3、10.2 节明确跨平台 `<userStateDir>`、OS 内核级文件句柄排他锁与 MCP 后台自举 `stdio: 'ignore'` 管道隔离 | A10、A12、A20 |
| R25 | 第 4.1、8.4 节统一锚定物理 `archRoot` / `projectRoot` 坐标系，消除 Monorepo 父子目录连接破坏性重绑 | A11、A20 |
| R26 | 第 5.2、5.4、8.2 节改用 `r-` 加八位随机串的永久 ID、存量数字 ID 零重写兼容、尾注词法边界与候选 `.reviews.json` 裸读防呆护栏 | A03、A05、A17、A18、A23 |
| R27 | 第 9.1、10.4 节明确归档物理落盘 `<userStateDir>/archives/` 与轻量 Git 引用，按权限拆分 `/reviews` 路由 | A30、A31 |
| R28 | 第 2.1、3.3、5.1、7.5 节明确 Core 静态提取、离线渲染边界与外置 jsdom 的版本要求 | A06、M1/M5 退出条件 |
| R29 | 第 8.1 节以 `AgentCapabilities` 按操作选择通道，安装模板不授予能力 | A12、A33 |
| R30 | 第 7.6～7.7、9.3 节删除默认档隐式批次和证据要求，保留已知失败处置 | A28、A34 |
| R31 | 第 7.6 节明确档位来源、升档与冻结，两档共用同一判定函数 | A15、A35 |
| R32 | 第 8.3、10.1 节区分宿主会话、进程和标签，明确未知身份的处理 | A28、A36 |
| R33 | 第 5.4、8.3～8.4、9.2 节区分必要写入上下文与可选交接 | A02、A17、A37 |
| R34 | 第 7.8 节按范围枚举并计算字节摘要，区分已跟踪文件、忽略项、缺失与 Git 故障 | A09、A22、A38 |
| R35 | 第 3.3、11.2 节按锁定依赖限定运行时，验证版本边界与实际打包产物 | M0、M1、M5 退出条件 |
| R36 | 第 5.2 节分开新 ID 生成与兼容读取，规定碰撞和迁移行为 | A03、A17、A39 |
| R37 | 第 4.1、7.2、7.8 节统一项目相对路径，仓库路径只用于 Git 适配器内部 | A11、A20 |
| R38 | 第 10.4 节只移除已核验归档的方案，保留兄弟草案，按归档 ID 导出 | A10、A31 |
| R39 | 第 5.1、6.1、7.5 节共享链接解析结果，补齐注释到浏览器跳转与键盘操作 | A06、A40 |
| R40 | 第 4.2、11.2 节明确跨平台文件锁绑定、预编译分发、故障降级及早期验证 | A10、A20、M0/M5 退出条件 |
| R41 | 第 8.1、9.1、11.2 节五个安装目标共用清单，包含 VS Code | A41 |
| R42 | 第 7.6、9.1 节写后自动判断待验收，读时重算，归档时在队列内复查 | A08、A34、A42 |

### 12.2 参考资料与实施前复核

- 原项目的 [功能说明](legacy-dsh.md)、[建模工作流](../data/skills/arch-modeling/SKILL.md) 和 [演进工作流](../data/skills/arch-evolve/SKILL.md) 定义现有行为与迁移兼容范围。
- [Agent Skills 开放规范](https://agentskills.io) 与 [Model Context Protocol（MCP）规范](https://modelcontextprotocol.io) 用于核对顶层 `skills/` 结构与通用工具协议。
- [OpenAI Codex 官方文档](https://developers.openai.com/codex) 与 [OpenAI Codex 开源仓库](https://github.com/openai/codex) 用于核对 `.agents/skills/`、`agents/openai.yaml`、`.codex/config.toml`、`codex://new` 深度链接与 App Server 协议版本。实际接入各宿主时按目标客户端版本验证，记录平台、配置、协议版本和不支持的能力。

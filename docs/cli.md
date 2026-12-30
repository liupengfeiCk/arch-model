# Arch Model 独立工作台使用指南

Arch Model 0.6 将架构图、批注和候选保存在业务项目内，用一个本地服务协调浏览器、CLI 和 MCP。单独使用 CLI 即可建模。无 Git 时可以编辑、推演和校验，有 Git 时还可查看 HEAD 与工作树差异。

## 运行与分发

需要 Node.js `^22.22.2 || ^24.15.0 || >=26.0.0`。构建使用 pnpm 10.28.0。建议在项目根目录执行下列命令。

```powershell
pnpm install --frozen-lockfile
pnpm run build
node dist/cli.js doctor --workspace examples/battle-game --json
node dist/cli.js check --workspace examples/battle-game --offline --json
node dist/cli.js open --workspace examples/battle-game
```

Windows 可用 `.\scripts\arch-model.ps1` 代替 `node dist/cli.js`。启动器优先使用开发目录 `.dev-runtime/node_modules/node-win-x64/bin/node.exe`，否则调用 PATH 中的 Node。临时运行时不提交到 Git，安装包也不包含 Node。直接使用样例时，保存批注和方案会修改该样例。可先复制 `examples/battle-game` 到临时目录，保留隐藏的 `.arch`。

在开发仓库运行 `pnpm run test:package --browser` 会构建并验证 `.artifacts/arch-model.tgz`。如需给外部宿主提供 PATH 中的命令，可在自己的开发环境执行 `npm install -g ./.artifacts/arch-model.tgz`，再用 `arch-model --version` 核对。下文中的 `arch-model` 均可换成上述本地启动方式。卸载全局包使用 `npm uninstall -g arch-model`，保留项目数据和本机归档。

## 接入业务项目

```powershell
Set-Location E:\github\MyGame
arch-model init --preview
arch-model init
arch-model open
```

- 用 `--workspace DIR` 或 `ARCH_MODEL_WORKSPACE` 指定项目目录。根目录优先，其次取最浅层唯一的 `.arch`。有多个同层项目时请指定其中一个。图路径相对 `.arch`，源码、日志和测试目录相对其父目录，命令里的资源路径使用正斜线。
- `init` 只创建缺失的建模目录。`init --ignore-evolve` 在终端预览并确认后追加 `/.arch/.evolve/`，已有跟踪关系保持原样。建议提交正式图和批注，临时方案单独导出。
- `open` 复用服务或启动后台实例。`open --no-browser` 打印一次性链接，链接 60 秒内使用。`serve [--port N]` 在前台运行，Ctrl+C 关闭。服务只监听 `127.0.0.1`。不要分享启动链接、会话或本地发现文件。
- `doctor` 检查绑定路径、连接和 Worker。`status` 查看协议、档位、可用操作、方案和异常。离线查询只报告只读操作，在线写入会按需连接服务。`--offline` 限于查询和预览。它会拒绝项目初始化、安装、写入、启动服务、打开看板和 MCP。`init --preview` 与 `setup TARGET --preview` 仍可用。
- 从现有 DSH 工程迁入时先备份整棵 `.arch`，停止原写入端。`migrate --preview` 只读预览。未映射的遗留记录、未知版本或不可信基线须先核实，不能直接复用旧批准。

看板遇到候选损坏或移除时，会保留所选方案并显示正式图的只读预览。可以等候候选修复，或选择“返回正式图”。会话过期后重新运行 `arch-model open`。外部创建或替换了 `.arch` 时，发现阶段会核对实际目录实例，旧服务退出，新调用按需重新连接。已经发出的写入仍应先查操作回执。

## 建模和批注

```powershell
arch-model tree --json
arch-model diagram get context.mmd --json
arch-model diff --json
arch-model review list --open --json
arch-model check battle --json
arch-model check --all-proposals --json
arch-model diagram write --schema
```

`diff` 比较 HEAD 与工作树正文。汇总省略仅工作区尾注变化的行，保留暂存、冲突和重命名信息。`diff PATH` 仍可查单图的索引和工作区状态。历史图不是有效 UTF-8 时，该行标为 `unavailable` 并返回 `error`，其他图继续比较。如果服务启动前已初始化 Git，看板会监听当前工作树的 `HEAD`、索引和 `logs/HEAD`。日志尚不存在时额外监听 `refs/heads`，首次提交后自动刷新。

普通读写接受 UTF-8 JSON 文件 `--input file.json`。机器写入也可通过标准输入传递。PowerShell 5.1 传中文时优先用文件。`--json` 返回 `{ "ok": true, "value": ... }` 或 `{ "ok": false, "error": ... }`。`--schema` 查看具体操作的输入。下面的示例在空项目中创建一张现状图，随后添加多节点批注。

```powershell
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$path = 'battle/domain.mmd'
@{
  operationId = [guid]::NewGuid().ToString()
  path = $path
  intent = 'model'
  expectedRevision = $null
  body = "flowchart LR`n    Attack --> Damage`n    Skill --> Damage"
} | ConvertTo-Json -Depth 8 | arch-model diagram write --json

$doc = (arch-model diagram get $path --json | ConvertFrom-Json).value
@{
  operationId = [guid]::NewGuid().ToString()
  path = $path
  expectedRevision = $doc.revision
  kind = 'question'
  targets = @('Attack','Skill')
  message = '两个入口的伤害计算是否一致？'
} | ConvertTo-Json -Depth 8 | arch-model review add --json
```

修正既有现状用 `intent=correct`，传入 `basis` 说明源码依据和当前 `expectedRevision`。正文不能携带批注指令。流程图、类图使用 `click Node href "./target.mmd"`，时序和状态图使用独立行 `%% @link #1 ./target.mmd "说明"`，也可将 `#1` 替换为参与者或状态 ID。内联脚本、Mermaid 初始化指令和越界路径不可用。

批注按实际持有者处理。`review reply`、`review resolve` 须携带 `path`、`reviewId`、`expectedRevision` 和 `expectedThreadDigest`。候选中继承的正式讨论需返回正式视图处理，派生问题可带 `origin`。人工操作包括重开、迁移、删除和清理已解决讨论。测试失败请用 `kind=drift` 与 `testFailure=true`，回复对应复跑结果后使用 `rerunPassed=true` 解决。重开后必须另附新的复跑回复。未报告测试不会显示通过。时序步骤内容发生变化时，先在“管理”中选择正确锚点。原编号也可以显式重新绑定。

`A & B --> C & D` 的四个节点都可批注。右栏“图中链接”提供带行号的键盘入口。收起右栏或进入专注模式时，入口随画布显示。原生 `click` 的 HTTP、HTTPS 和 mailto 地址单独展示，不进入图谱依赖范围。既有 `@reply` 的未知 `key=value` 扩展随讨论保留，重复属性与无主回复会报错。

## 校验结果怎么读

| 调用 | 覆盖范围 | 判读 |
| --- | --- | --- |
| `check` | 正式图完整视图 | `coverage=full` |
| `check PATH...`，可带 `--proposal ID` | 指定路径 | `coverage=partial`，只代表请求的范围 |
| `check --proposal ID` 或 MCP `arch_proposal_check` | 草案与已批准方案均按 `reviewScope` 检查目标及关联依赖 | `target.coverage=acceptance`。差异归零后另验正式图。显式清空范围时批准前也验删除基线 |
| `check --all-proposals` | 每个候选的完整有效视图 | 含范围外的继承图，另列损坏的方案 |

方案检查的 `passed` 表示本次应执行的图谱与删除清单校验通过。`phase`、`blockers` 和 `readyForArchive` 表示业务进度、阻塞项和当前归档资格。仍有差异、讨论或严格档复核待办时，校验可能通过，归档仍不可用。`proposal status ID` 中对应字段为 `checksPassed` 和 `available` 中是否含 `archive`。显式删除最后一张图时核对 `emptyDeletion` 和 `deletedDiagrams`，原始报告保留 `status=empty` 与 `passed=false`，不会把空集计为成功渲染。

## 默认档的完整路径

1. 把下列请求保存为 `draft.json`，用 `arch-model proposal write --input draft.json --json` 建立草案。示例操作号仅供一次使用。范围可写目录或图路径，`.` 表示全项目。源码可改范围须单独声明。

```json
{
  "operationId": "draft-demo-1",
  "proposalId": "battle-kernel",
  "proposalRevision": null,
  "meta": {
    "title": "统一伤害结算",
    "scope": ["battle"],
    "sourceScope": { "write": ["src/battle"] }
  }
}
```

2. 先 `diagram get battle/domain.mmd --proposal battle-kernel --json`。使用当前 `proposalRevision`、`stateRevision`，以 `intent=candidate` 写入目标。首次覆盖继承图用 `mode=replace`、`expectedRevision=null`、`expectedSourceRevision=<返回的 sourceRevision>`。更新已有覆盖用其 `revision`。新增图用 `mode=create` 和空版本。删除意图放在 `meta.deletedDiagrams`。可在看板中直接完成这些操作。
3. `proposal diff battle-kernel` 列出清单，`check --proposal battle-kernel` 校验目标。`proposal rebase battle-kernel --preview` 查看原基线、正式现状和候选目标。冲突时在看板核对并选择采纳正式图或保留候选。范围变化需重建基线。
4. 用户通过看板或 `arch-model proposal approve battle-kernel` 确认目标和授权。仅锁定用 `--lock-only`，之后另行 `proposal authorize battle-kernel`。批准不会启动 Agent 或修改业务代码。
5. 实施者先读 `proposal status battle-kernel --json`，确认有效授权和允许范围，按实际实现进度执行 `diagram write`。请求含 `intent=implement`、`proposalId`、`authorizationId`、最新两种方案版本、正式图 `expectedRevision`、`path` 和实际正文。正式图删除使用人工命令 `diagram delete PATH --proposal ID`。
6. 每次成功写入返回 `operationId` 和适用的 `next` 版本。差异归零后自动重验，符合条件时进入 `Reviewing`。无需创建交接任务、登记批次或另行提交验收。用户核实实际实现后在看板确认，或运行 `arch-model proposal archive battle-kernel`。

常规编辑继续提供标题和范围，未传的可选字段沿用原值。裁决清单可省略。若已登记，`keep` 要求目标图保留相应锚点。`cut` 后可移除节点或整图，校验仍可从方案基线定位原目标。`pending` 和 `discuss` 也能定位已移除的目标，但仍须在批准前裁决。

已有裁决不能通过重写草案删除或重置。用户可在“裁决”选择“撤回此裁决项”，或用 `proposal decide ID --input decision.json` 提交包含 `decisionId`、`verdict=remove` 和 `reason` 的请求。

以下情况才需要额外处理。

- 正式图与目标提前一致时，先核对三方差异并重建基线。没有实际变更的副本用 `inherit` 恢复继承。移除候选独有图前先处理未解决讨论。
- 删除范围内最后一张图须确认 `emptyTarget=true`。只读依赖仍需通过校验。意外删除了清单上的正式图时，如果它还有未结讨论，可用 `proposal restore-missing ID --path PATH` 恢复基线正文及已记录的批注。已有文件不会被覆盖。
- 已授权的 standard 方案可以用 `proposal accept-change ID --path PATH --reason "核实原因"` 确认清单内的外部变更。未经授权的改动不算实施进度。确认外部删除也需检查悬空引用、未结讨论和失败记录。

用户可通过 `pause`、`resume`、`revoke`、`return`、`replace`、`abort`、`discard` 处理例外。已实施的源码不会被 Arch Model 回滚。人工命令需要交互式终端展示预览并输入 `yes`，不能用管道替代确认。机器请求收到版本冲突后需重新读取，不能直接覆盖。

## 严格档

项目默认档位由 `.arch/config.yml` 中的 `governance: strict` 指定，也可在草案中单独升档。批准后冻结档位。仅文档变更需在 `meta.documentationOnly` 说明理由。其余变化使用 `impl` 工作项、`sourceScope.read/write/inputs/exclude` 和 `meta.tests`，每个测试包含 `id`、`command` 和 `implIds`。以 `proposal status ID --json` 中的 `strict.ids` 为准。相同的旧批注短号会按持有者区分。`impl[].origin` 保存原始位置，`reviewId` 指向当前批注。

1. 独立会话用 `evidence recheck ID` 取得输入快照，`evidence submit ID` 提交 `stage=design`、目标摘要、快照和逐项结论。MCP 进程号和自报标签不证明独立。身份未知时由用户核实并确认报告，已知自审拒绝。
2. 用户分别执行 `proposal approve ID`、`proposal authorize ID`。实施者用 `batch start ID` 登记 `implIds`、`files`、`tests`，计划删除源码须明确列入 `deletedFiles`。后续写入携带该批次 ID 和授权。
3. 测试前执行 `evidence recheck ID`，在受控输入范围外保存实际日志。`test record ID` 报告测试前的 `sourceSnapshotId`、运行时间、命令、相对目录、退出码、日志相对路径和 SHA-256。由用户或 Agent 按项目约定实际运行测试，服务不执行方案中的命令。`batch complete ID` 核对实际修改和结果。失败用 `batch fail ID`，越界更改和未计划删除需先恢复。重新授权后新批次引用 `retryOf`。
4. 输入、测试和两套图验收通过后，由独立复核者提交 `stage=implementation`、批次及测试运行 ID。确认后同步关闭对应 `impl`，用户最后归档。受控输入变化、日志变化、未登记改动和未解释的删除会阻塞。

仅严格档删图遇到待复核的正式 `impl` 时，可将它迁至范围内其他正式图。没有合适目标时，用户可以在确认删图时选择转入方案的删除记录，或为 `diagram delete` 的 JSON 请求提供 `transferImpl: true` 和 `batchId`。转移保留工作项 ID 和来源，完成复核后才会关闭。

`logDigest` 用原始文件字节计算，包含 BOM 和换行，接受大小写十六进制。Windows 可直接使用 `(Get-FileHash .\logs\unit.log -Algorithm SHA256).Hash`。日志须为项目内不超过 8 MiB 的普通文件。查看 `unverifiedReason` 定位登记失败原因。`strict.records.tests` 的 `currentLogIssue` 可说明后来发生的日志变化。无 Git 时建议缩小读写范围或用 `sourceScope.exclude` 排除生成物和包管理器的联接目录，`inputs` 中的显式输入仍会核验。

在“严格档核验”或交互式 `proposal confirm-review ID --input report.json` 中对照复核身份与本阶段参与者。`report.json` 包含 `reportId`。同一 MCP 实例或标签会显示提示，只有可比较的宿主会话身份用于自动判定。无法核实独立性时保留阻塞。

## Coding Agent 与交接

```powershell
arch-model setup codex --project --preview
arch-model setup codex --project
arch-model setup codex --project --uninstall
arch-model mcp --workspace E:\github\MyGame
```

| 参数 | 项目配置 | 技能目录 |
| --- | --- | --- |
| `codex` | `.codex/config.toml` 的 `mcp_servers.arch_model` | `.agents/skills` |
| `claude` | `.mcp.json` 的 `mcpServers.arch_model` | `.claude/skills` |
| `cursor` | `.cursor/mcp.json` 的 `mcpServers.arch_model` | `.agents/skills` |
| `vscode` | `.vscode/mcp.json` 的 `servers.arch_model`，显式使用 stdio | `.agents/skills` |
| `generic` | `AGENTS.md` 的托管片段 | `.agents/skills` |

`setup` 只支持项目级安装，`--project` 可省略。服务命令为 `arch-model mcp`。确保宿主能从 PATH 运行该命令并从项目目录启动。安装与卸载都需要预览确认。每套技能包含入口和按需阅读的 `references/method.md`。

卸载依据本机 `installations.json`，最后一个共享目标卸载后移除托管项并清理本次安装创建的空目录。已有空文件、手工修改的技能、其他服务和业务数据保留。新克隆或更换状态目录后若缺少归属记录，输出 `skipped=true` 与 `warnings`，请按提示核对配置和技能路径。Codex 配置的结束注释不会结束 TOML 表，追加的字段仍属于该表时会保留原文并报告冲突。

按每个操作实际可用的工具选路。优先使用 `arch_get_status`、`arch_get_diagram` 等匹配工具，缺少对应工具时使用等价 CLI。两者均不可用时只分析可读内容，明确未核实的候选讨论和程序校验。权限失败或冲突不能换通道重试。候选讨论存储在独立文件中，必须通过服务读取，禁止直接读写 `.arch/.evolve` 下的文件来代替服务查询。

交接默认生成通用文本。选择宿主后可显式开启可用的技能前缀或 Codex 桌面预填链接。接到任务后先 `task check ID`，写入带 `taskId` 和当前版本。任务不能授予权限。交接限制也覆盖删除清单、继承和裁决项引用的图。分支切换、外部修改、授权变动和批次关闭可使任务过期。没有看板任务时允许直接使用 CLI 或 MCP。

可选 `arch-model serve --embedded codex` 需前台独占该项目的服务。使用本机 PATH 中的 Codex 可执行文件，或用 `ARCH_MODEL_CODEX_BIN` 指定项目目录外的绝对路径。通过交接面板选择 Codex 并新建或恢复本工作台创建的会话。确认发送后才会把任务交给已配置的模型，可能产生模型用量。工具权限请求与架构批准分离。连接中断后显式恢复并核对上一次回合，服务不会自动重发。普通使用无需安装 Codex。

## 持久化和故障排查

| 平台 | 默认用户状态目录 |
| --- | --- |
| Windows | `%LOCALAPPDATA%\arch-model` |
| macOS | `~/Library/Application Support/arch-model` |
| Linux | `$XDG_STATE_HOME/arch-model` 或 `~/.local/state/arch-model` |

`runtime` 存放写锁、发现文件、在途日志和幂等结果，`tasks` 存交接，`archives` 存可校验的归档与迁移备份。各目录按物理建模根隔离。测试可通过 `ARCH_MODEL_STATE_DIR` 指定项目外的专用目录。同一个项目即使指定不同状态目录也只能有一个写入者。日志、归档、交接和操作回执按状态目录保存，恢复时要使用原目录。物理建模根被替换后不能沿用原任务、操作回执或内嵌会话。

- 网络中断后用 `operation get OPERATION_ID --json` 查询结果。指定的操作号只能用于原请求。看板在当前页面保留未确认的操作号，重试会先查回执。若未查到回执且版本已变化，须核对后再提交。人工操作的回执可以在已认证的看板或交互终端中核对。服务异常退出时由系统释放句柄锁，下一实例按在途日志恢复，第三方改动会暂停恢复。
- `recovery list` 返回中断操作、版本摘要、异常候选和归档。在途日志可读时显示写入前的完整视图，校验暂停。保留现场，再确认 `recovery continue ID` 或 `recovery rollback ID`。重启会沿用已记录的恢复方向。`recovery restore ARCHIVE_ID --proposal NEW_ID` 仅恢复到新草案。`recovery purge ARCHIVE_ID` 永久删除对应归档，须另行确认。
- 已知格式的损坏方案或多重批准冲突可在“归档与恢复”中预览隔离，也可用 `recovery isolate PROPOSAL_ID`。确认后完整备份并移出活动目录，冲突中保留的授权会暂停。经过校验的材料可以恢复成无授权新草案。无法构成草案时仅保存原始备份。未知版本只读保留。
- `proposal export ID -o file.json` 或 `proposal export --archive ARCHIVE_ID -o file.json` 导出候选包，`proposal import NEW_ID --input file.json` 先预览再导入。图谱、摘要和讨论中的 `/users/profile` 与 `GET /home/feed/latest` 会原样保留。摘要或讨论中形似本机路径的接口请写明 HTTP 方法，例如 `GET /home/feed`。遇到 `SENSITIVE_DATA` 时请核对本机路径、查询参数和凭据。共享前人工审阅图谱、讨论与测试说明，规则检查不能识别所有敏感自由文本。
- 看板“归档与恢复”可预览并下载活动方案或可还原的归档，导入时使用新 ID 并逐图核对三方差异。清理会永久删除选中的本机归档，需要单独确认。旧版迁移先比较原候选和当前正式图，逐图选择处理方式并确认基线。迁移会备份旧目录，创建无授权的新草案。
- 遇到 `LOCK_UNAVAILABLE` 时检查 Koffi 预编译依赖、文件权限和文件系统锁支持。缺少锁时保留离线只读校验，禁止写入。锁和浏览器凭据用于避免误操作和跨站访问，同账号进程之间没有强隔离。

## 退出码

| 退出码 | 含义 |
| --- | --- |
| 0 | 命令成功。方案检查成功时仍须另看 `readyForArchive` |
| 1 | 已生成检查报告，校验失败或覆盖不完整。JSON 仍有 `ok=true` 与 `value.passed=false` |
| 2 | 请求无效、权限不足、缺少对象或输入数据无效，包括 400、401、403、404、422。人工确认取消也返回 2 |
| 3 | 409 版本或状态冲突。导出遇到已有文件返回 `OUTPUT_EXISTS`，保留原文件，请更换 `--output` 路径 |
| 4 | 环境、锁支持、文件读写或服务异常 |

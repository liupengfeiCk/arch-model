# Arch Model · 本地架构工作台

独立版支持 Mermaid 架构建模、可视化下钻、多节点批注、候选比较、实施和归档。可单独使用看板或 CLI，也可通过通用 Agent Skills、MCP 接入 Codex、Claude Code、Cursor 与 VS Code。

![Arch Model 独立版看板与战斗样例](images/standalone-board.png)

## 快速体验

使用 Node.js `^22.22.2 || ^24.15.0 || >=26.0.0` 和 pnpm 10.28.0，在仓库根目录运行。

```powershell
pnpm install --frozen-lockfile
pnpm run build
node dist/cli.js check --offline --workspace examples/battle-game
node dist/cli.js open --workspace examples/battle-game
```

样例包含战斗逻辑、七张架构图和历史讨论。试写前可复制整个 `examples/battle-game` 目录，保留隐藏的 `.arch` 目录。Windows 也可用 `.\scripts\arch-model.ps1` 代替 `node dist/cli.js`。

## 日常使用

- **建模与批注**　打开项目的 `.arch/`，沿图中链接下钻，选择节点或时序步骤发起讨论。
- **架构演进**　默认 `standard` 档下，创建草案并修改候选图。用户批准即授权实施，按实现进度更新正式图。差异归零后，用户核验并归档。需要独立复核与测试证据时可启用 `strict`。
- **接入 Agent**　[使用指南](docs/cli.md) 介绍 CLI、Skill 和 MCP 配置。安装命令后，在业务项目中运行 `arch-model setup codex --project --preview` 即可预览 Codex 配置。

开发者可运行 `pnpm run verify` 验证构建、测试、样例和看板。独立化设计、验收记录及终审报告保存在源码仓库的 [docs 目录](docs/)。DSH 插件原文提供[中文版](docs/legacy-dsh.md)和[英文版](docs/legacy-dsh.en.md)。依赖许可见[第三方资源声明](THIRD_PARTY.md)。

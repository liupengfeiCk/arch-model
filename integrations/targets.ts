import { targets, type HostTarget } from '../packages/contracts/index.ts'

type Template = { config: string; skills: string; table?: 'mcpServers' | 'servers' }
const common = '.agents/skills'
export const templates: Record<HostTarget, Template> = {
  codex: { config: '.codex/config.toml', skills: common },
  claude: { config: '.mcp.json', skills: '.claude/skills', table: 'mcpServers' },
  cursor: { config: '.cursor/mcp.json', skills: common, table: 'mcpServers' },
  vscode: { config: '.vscode/mcp.json', skills: common, table: 'servers' },
  generic: { config: 'AGENTS.md', skills: common },
}
export { targets }
export const skillNames = ['arch-modeling', 'arch-review', 'arch-evolve'] as const

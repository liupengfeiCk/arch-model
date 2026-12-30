import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { asProblem, mcpOperations, mutations, schemas, type Op } from '../contracts/index.ts'

const help: Partial<Record<Op, string>> = {
  get_status: 'Read workspace binding, proposals and service operations. Does not grant permissions.',
  get_tree: 'List effective diagrams in a formal or candidate view.',
  get_diagram: 'Read Mermaid body, revision, links and merged reviews with their actual owners.',
  diagram_write:
    'Write body only. Use null revision for new files. Use sourceRevision from get_diagram as expectedSourceRevision on first override.',
  proposal_write:
    'Create a scoped draft (proposalRevision null) or update a draft using its current versions.',
  proposal_progress: 'Inspect versions, scope, outstanding differences, eligibility and blockers.',
  proposal_check:
    'Check the proposal review scope. passed covers the checks, readyForArchive separately reports eligibility. Explicit paths request a partial check.',
  evidence_submit:
    'Submit an independent strict review for the exact inspected inputs. Unknown identity requires user confirmation.',
  review_reply: 'Reply in the owner view using expectedRevision and expectedThreadDigest.',
  operation_get: 'Read previous result after a lost response. Never blindly replay writes.',
}
export async function serveMcp(call: (op: Op, input: unknown) => Promise<unknown>) {
  const server = new McpServer({ name: 'arch-model', version: '0.6.0' })
  for (const op of mcpOperations) {
    const write = mutations.has(op)
    server.registerTool(
      'arch_' + op,
      {
        description:
          help[op] ??
          'Arch Model: ' +
            op.replaceAll('_', ' ') +
            (write ? '. Requires operationId and current versions.' : '. Read only.'),
        inputSchema: schemas[op],
        annotations: {
          readOnlyHint: !write,
          destructiveHint: op === 'diagram_write' || op === 'proposal_write',
          openWorldHint: false,
          idempotentHint: true,
        },
      },
      async (input: unknown) => {
        try {
          const value = await call(op, input)
          return {
            content: [{ type: 'text' as const, text: JSON.stringify(value) }],
            structuredContent: { value },
          }
        } catch (e) {
          return {
            isError: true,
            content: [{ type: 'text' as const, text: JSON.stringify(asProblem(e).toJSON()) }],
          }
        }
      },
    )
  }
  const transport = new StdioServerTransport()
  await server.connect(transport)
  process.stdin.on('end', () => {
    void server.close()
  })
}

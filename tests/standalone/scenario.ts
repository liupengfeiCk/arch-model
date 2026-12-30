import { afterEach } from 'vitest'
import { Engine } from '../../packages/core/engine.ts'
import type { Actor } from '../../packages/core/strict.ts'
import { uid } from '../../packages/core/paths.ts'
import { fixture } from './fixtures.ts'
import type { Op } from '../../packages/contracts/index.ts'
export const path = 'battle/domain.mmd'
export const base = 'flowchart LR\nA[Alpha] --> B[Beta]'
export const next = 'flowchart LR\nB[Beta] --> A[Alpha]'
export const person: Actor = { channel: 'browser', human: true }
export const agent: Actor = {
  channel: 'mcp',
  human: false,
  host: 'local',
  hostSessionId: 'contributor',
  mcpInstanceId: 'shared',
}
export const reviewer: Actor = { ...agent, hostSessionId: 'reviewer' }
let active: Engine | undefined
afterEach(async () => {
  await active?.dispose()
  active = undefined
})
export async function restart(ws: Engine['ws']) {
  await active?.dispose()
  active = new Engine(ws, { writer: true })
}
export function workspace() {
  const { ws, project } = fixture({ [path]: base + '\n' })
  active = new Engine(ws, { writer: true })
  async function run(op: Op, params: Record<string, unknown> = {}, actor = agent): Promise<any> {
    return active!.run(op, params, actor)
  }
  const change = (op: Op, params: Record<string, unknown>, actor = agent) =>
    run(op, { operationId: uid(), ...params }, actor)
  const human = (op: Op, params: Record<string, unknown>) =>
    change(op, { ...params, confirmed: true }, person)
  const proposalId = 'alpha'
  const status = () => run('proposal_progress', { proposalId })
  const versions = async () => {
    const { proposalRevision, stateRevision } = await run('proposal_diff', { proposalId })
    return { proposalId, proposalRevision, stateRevision }
  }
  const act = async (action: string, rest = {}) =>
    human('proposal_action', {
      ...(await versions()),
      previewDigest: (await run('proposal_diff', { proposalId })).previewDigest,
      action,
      ...rest,
    })
  const meta = { title: 'Alpha', scope: ['battle'] }
  const create = (extra = {}, id = proposalId) =>
    change('proposal_write', { proposalId: id, meta: { ...meta, ...extra }, proposalRevision: null })
  const formal = () => run('get_diagram', { path })
  const candidate = () => run('get_diagram', { path, proposalId })
  const replace = async () =>
    change('diagram_write', {
      ...(await versions()),
      intent: 'candidate',
      path,
      body: next,
      mode: 'replace',
      expectedRevision: null,
      expectedSourceRevision: (await formal()).revision,
    })
  const implement = async (authorizationId: string, rest = {}, actor = agent) =>
    change(
      'diagram_write',
      {
        ...(await versions()),
        intent: 'implement',
        path,
        body: next,
        authorizationId,
        ...rest,
        expectedRevision: (await formal()).revision,
      },
      actor,
    )
  return {
    ws,
    project,
    run,
    change,
    human,
    proposalId,
    status,
    versions,
    act,
    create,
    formal,
    candidate,
    replace,
    implement,
  }
}

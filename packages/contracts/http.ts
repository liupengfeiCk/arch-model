import type { Op } from './index.ts'
const p = '/proposals/:proposalId'
export const routes: Record<Op, readonly ['GET' | 'POST' | 'PUT' | 'DELETE', string]> = {
  get_status: ['GET', '/status'],
  get_tree: ['GET', '/tree'],
  get_diagram: ['GET', '/diagram'],
  get_diff: ['GET', '/diff'],
  diagram_write: ['PUT', '/diagram'],
  diagram_delete: ['DELETE', '/diagram'],
  diagram_check: ['POST', '/checks'],
  proposal_check: ['POST', p + '/checks'],
  review_list: ['GET', '/reviews'],
  review_add: ['POST', '/reviews'],
  review_reply: ['POST', '/reviews/:reviewId/replies'],
  review_resolve: ['POST', '/reviews/:reviewId/status'],
  review_reopen: ['POST', '/reviews/:reviewId/reopen'],
  review_delete: ['DELETE', '/reviews/:reviewId'],
  review_transfer: ['POST', '/reviews/transfer'],
  review_clear_resolved: ['POST', '/reviews/clear-resolved'],
  proposal_list: ['GET', '/proposals'],
  proposal_get: ['GET', p],
  proposal_progress: ['GET', p + '/progress'],
  proposal_write: ['PUT', p],
  proposal_diff: ['GET', p + '/diff'],
  proposal_decide: ['POST', p + '/decisions'],
  proposal_rebase_preview: ['GET', p + '/rebase'],
  proposal_rebase: ['POST', p + '/rebase'],
  proposal_action: ['POST', p + '/actions'],
  proposal_export: ['POST', p + '/export'],
  proposal_import: ['POST', '/proposals/import'],
  task_create: ['POST', '/tasks'],
  task_get: ['GET', '/tasks/:taskId'],
  task_check: ['POST', '/tasks/:taskId/check'],
  task_revoke: ['POST', '/tasks/:taskId/revoke'],
  batch_start: ['POST', p + '/batches'],
  batch_complete: ['POST', p + '/batches/:batchId/result'],
  batch_fail: ['POST', p + '/batches/:batchId/fail'],
  test_record: ['POST', p + '/test-runs'],
  test_list: ['GET', p + '/test-runs'],
  evidence_submit: ['POST', p + '/evidence'],
  evidence_list: ['GET', p + '/evidence'],
  evidence_recheck: ['POST', p + '/evidence/recheck'],
  operation_get: ['GET', '/operations/:operationId'],
  recovery_list: ['GET', '/recovery'],
  recovery_action: ['POST', '/recovery/:recoveryId/actions'],
  archive_export: ['POST', '/archives/:archiveId/export'],
  migration_preview: ['GET', '/migration'],
  migration_apply: ['POST', '/migration'],
}

// The recovery URL identifies the object being acted on. Isolation
// addresses a proposal, restore/purge address an archive.
export function routeField(param: string, action: unknown) {
  return param === 'recoveryId' ? (action === 'isolate' ? 'proposalId' : 'archiveId') : param
}
export function endpoint(op: Op, input: Record<string, unknown>) {
  const [method, template] = routes[op]
  const fields = { ...input }
  let url =
    '/api/v1' +
    template.replace(/:(\w+)/g, (_, param: string) => {
      const key = routeField(param, fields.action)
      const value = fields[key]
      delete fields[key]
      if (!value) throw Error('Missing ' + key)
      return encodeURIComponent(String(value))
    })
  if (method === 'GET') {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(fields)) if (value != null) params.set(key, String(value))
    if (params.size) url += '?' + params
  }
  return { method, url, body: method === 'GET' ? undefined : JSON.stringify(fields) }
}

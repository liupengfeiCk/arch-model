import { endpoint } from '../contracts/http.ts'
import type { Op } from '../contracts/index.ts'
let csrf = ''
export async function request<T>(
  url: string,
  method = 'GET',
  body?: string,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(url, {
    method,
    body,
    signal,
    headers: body ? { 'Content-Type': 'application/json', 'X-Arch-CSRF': csrf } : {},
  })
  if (response.status === 401 && typeof window !== 'undefined')
    window.dispatchEvent(new Event('arch-session-expired'))
  const data = await response.json()
  if (!data.ok)
    throw Object.assign(new Error(data.error?.message ?? response.statusText), data.error, {
      status: response.status,
    })
  return data.value
}
export async function session() {
  const ticket = new URLSearchParams(location.hash.slice(1)).get('ticket')
  if (ticket) history.replaceState(null, '', location.pathname)
  const result = await request<{ csrf: string }>(
    '/api/v1/session',
    ticket ? 'POST' : 'GET',
    ticket ? JSON.stringify({ ticket }) : undefined,
  )
  csrf = result.csrf
}
export async function api<T>(op: Op, params: Record<string, unknown> = {}, signal?: AbortSignal) {
  const { url, method, body } = endpoint(op, params)
  return request<T>(url, method, body, signal)
}
// Keep only unresolved requests in this page. An SSE refresh can advance
// revision fields before a user retries the same action.
const uncertain = new Map<string, { operationId: string; request: string }>()
function writeKey(op: Op, input: Record<string, unknown>) {
  return JSON.stringify([
    op,
    Object.fromEntries(
      Object.entries(input).filter(
        ([field]) =>
          !['expectedRevision', 'proposalRevision', 'stateRevision', 'expectedThreadDigest'].includes(field),
      ),
    ),
  ])
}
export function hasPendingWrite(op: Op, input: Record<string, unknown>) {
  return uncertain.size > 0 && uncertain.has(writeKey(op, input))
}
export async function write<T>(op: Op, input: Record<string, unknown>): Promise<T> {
  const key = writeKey(op, input)
  const prior = uncertain.get(key)
  const operationId = prior?.operationId ?? crypto.randomUUID()
  async function result() {
    const value = await api<T>('operation_get', { operationId })
    uncertain.delete(key)
    return value
  }
  if (prior) {
    try {
      return await result()
    } catch (error) {
      if ((error as { status?: number }).status !== 404) throw error
      // A lookup may ignore revisions. A retry that writes must use the
      // original versions and cannot silently adopt a refreshed document.
      if (prior.request !== JSON.stringify(input)) {
        uncertain.delete(key)
        throw new Error('未查到原操作回执。请核对图谱版本后再提交。')
      }
    }
  }
  try {
    const value = await api<T>(op, { ...input, operationId })
    uncertain.delete(key)
    return value
  } catch (error) {
    const status = (error as { status?: number }).status
    if (status && status < 500) {
      uncertain.delete(key)
      throw error
    }
    uncertain.set(key, { operationId, request: JSON.stringify(input) })
    try {
      return await result()
    } catch {
      throw new Error('写入结果尚未确认，请重试同一操作以核对回执。操作 ID ' + operationId)
    }
  }
}

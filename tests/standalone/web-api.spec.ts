import { expect, it, vi, afterEach } from 'vitest'
import { hasPendingWrite, write } from '../../packages/web/api.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

it.each([false, true])(
  'C24: reconciling a lost write when the receipt is absent (revision changed: %s)',
  async (changed) => {
    const posts: string[] = [],
      lookups: string[] = []
    vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
      if (options.method === 'POST') {
        posts.push(String(options.body))
        if (posts.length === 1) throw Error('offline before delivery')
        return Response.json({ ok: true, value: { reviewId: 'r1' } })
      }
      lookups.push(url)
      return Response.json({ ok: false, error: { code: 'NOT_FOUND' } }, { status: 404 })
    })
    const request = {
      path: 'context.mmd',
      expectedRevision: 'first',
      kind: 'question',
      message: 'check once',
    }
    await expect(write('review_add', request)).rejects.toThrow(/操作 ID/)
    const retry = { ...request, expectedRevision: changed ? 'second' : 'first' }
    expect(hasPendingWrite('review_add', retry)).toBe(true)
    if (changed) {
      await expect(write('review_add', retry)).rejects.toThrow(/核对图谱版本/)
      expect(posts).toHaveLength(1)
    } else {
      expect(await write('review_add', retry)).toMatchObject({ reviewId: 'r1' })
      expect(posts).toEqual([posts[0], posts[0]])
    }
    const receipt = '/api/v1/operations/' + JSON.parse(posts[0]).operationId
    expect(lookups).toEqual([receipt, receipt])
    expect(hasPendingWrite('review_add', request)).toBe(false)
  },
)

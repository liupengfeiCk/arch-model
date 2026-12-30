import { describe, expect, it } from 'vitest'
import { selectSessionDirectory } from '../src/ui/session-directory.ts'

describe('selectSessionDirectory (local DSH 0.3/0.4 compatible selector)', () => {
  it('prefers the live projection value over row projection and cwd', () => {
    const state = {
      projectionsBySession: {
        s1: { values: { workingDirectory: '/live/project' } },
      },
      byId: {
        s1: { projectionValues: { workingDirectory: '/row/projection' }, cwd: '/header/cwd' },
      },
    }
    expect(selectSessionDirectory(state, 's1')).toBe('/live/project')
  })

  it('falls back to row projectionValues when the live projection is absent', () => {
    const state = {
      projectionsBySession: {},
      byId: {
        s1: { projectionValues: { workingDirectory: '/row/projection' }, cwd: '/header/cwd' },
      },
    }
    expect(selectSessionDirectory(state, 's1')).toBe('/row/projection')
  })

  it('falls back to byId cwd when both projected values are absent', () => {
    const state = {
      projectionsBySession: { s1: {} },
      byId: { s1: { projectionValues: {}, cwd: '/header/cwd' } },
    }
    expect(selectSessionDirectory(state, 's1')).toBe('/header/cwd')
  })

  it('treats missing, null, and non-string projected values as empty at each layer', () => {
    const state = {
      projectionsBySession: {
        s1: { values: { workingDirectory: null } },
        s2: { values: { workingDirectory: 42 } },
      },
      byId: {
        s1: { projectionValues: { workingDirectory: null }, cwd: '/header/s1' },
        s2: { projectionValues: { workingDirectory: true }, cwd: '/header/s2' },
        s3: {},
      },
    }
    expect(selectSessionDirectory(state, 's1')).toBe('/header/s1')
    expect(selectSessionDirectory(state, 's2')).toBe('/header/s2')
    expect(selectSessionDirectory(state, 's3')).toBeUndefined()
    expect(selectSessionDirectory(state, 'unknown')).toBeUndefined()
    expect(selectSessionDirectory(undefined, 's1')).toBeUndefined()
    expect(selectSessionDirectory({}, 's1')).toBeUndefined()
  })

  it('keeps the old selector behavior for an explicit empty-string projection', () => {
    const state = {
      projectionsBySession: { s1: { values: { workingDirectory: '' } } },
      byId: { s1: { projectionValues: { workingDirectory: '/row' }, cwd: '/cwd' } },
    }
    expect(selectSessionDirectory(state, 's1')).toBe('')
  })
})

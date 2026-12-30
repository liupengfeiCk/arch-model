import { DiagramRenderAdapter } from '../../src/diagram-render-adapter.ts'
import { anchors, links } from './diagrams.ts'
import { digest, inScope, validPath } from './paths.ts'
import type { View } from './model.ts'

export interface Failure {
  path: string
  stage: string
  error: string
  line?: number
}
export interface CheckReport {
  view: string
  coverage: 'full' | 'partial' | 'acceptance'
  inputRevision: string
  requestedPaths: string[]
  expectedPaths: string[]
  scannedPaths: string[]
  missingPaths: string[]
  skippedPaths: string[]
  failures: Failure[]
  complete: boolean
  passed: boolean
  status: string
}

export class Checker {
  private renderer = new DiagramRenderAdapter()
  private verified = new Set<string>()
  async dispose() {
    await this.renderer.dispose()
  }
  async check(view: View, paths?: string[], acceptance = false): Promise<CheckReport> {
    const failures: Failure[] = [],
      scannedPaths: string[] = [],
      skippedPaths: string[] = [],
      missingPaths: string[] = []
    const available = new Set([...view.paths, ...Object.keys(view.model.errors)])
    const requestedPaths = paths ?? [...available].sort()
    const expected = new Set<string>()
    for (const path of requestedPaths) {
      if (path !== '.' && !Object.hasOwn(view.model.errors, path)) validPath(path)
      const matched = [...available].filter((key) => inScope(key, [path]))
      if (!matched.length) {
        missingPaths.push(path)
        expected.add(path)
      }
      for (const name of matched) expected.add(name)
    }
    for (const path of [...expected].sort()) {
      if (missingPaths.includes(path)) continue
      const doc = view.entries.get(path)
      if (!doc) {
        skippedPaths.push(path)
        failures.push({ path, stage: 'read', error: view.model.errors[path] || 'Cannot read diagram' })
        continue
      }
      scannedPaths.push(path)
      for (const issue of doc.issues)
        failures.push({ path, stage: 'trailer', line: issue.line, error: issue.message })
      for (const link of links(path, doc.body, view.paths)) {
        if (link.error) failures.push({ path, stage: 'link', line: link.line, error: link.error })
      }
      for (const t of view.threads(path)) {
        if (t.unbound.length && t.status === 'open' && (!view.proposal || t.ownerProposalId)) {
          failures.push({ path, stage: 'anchor', error: t.id + ' lost ' + t.unbound.join(', ') })
        }
      }
      if (this.verified.has(doc.bodyDigest)) continue
      if (/^\s*%%\s*\{\s*init\b|^\s*---\s*$/im.test(doc.body)) {
        failures.push({ path, stage: 'configuration', error: 'Inline Mermaid configuration is disabled' })
        continue
      }
      const result = await this.renderer.check(doc.body)
      if (!result.ok) {
        const fault = /worker|MODULE_NOT_FOUND|Cannot find module|timed out|aborted|disposed/i.test(
          result.error,
        )
        if (fault) skippedPaths.push(path)
        failures.push({ path, stage: fault ? 'checker' : result.stage, error: result.error.slice(0, 2048) })
      } else {
        if (this.verified.size >= 2048) this.verified.clear()
        this.verified.add(doc.bodyDigest)
      }
    }
    if (view.proposal && (!paths?.length || acceptance)) {
      for (const { id, diagram, targets, verdict } of view.proposal.meta.edgeDecisions) {
        const doc = view.entries.get(diagram)
        const current = doc && anchors(doc.body)
        // A cut can remove its own anchor. The saved baseline survives implementation.
        const base = verdict === 'keep' ? undefined : view.proposal.base.get(diagram)
        const prior = base === undefined || base === doc?.body ? undefined : anchors(base)
        if ((!current && !prior) || targets.some((t) => !current?.has(t) && !prior?.has(t))) {
          failures.push({
            path: diagram,
            stage: 'decision',
            error: 'Missing decision target: ' + id,
          })
        }
      }
    }
    const complete = !skippedPaths.length && !missingPaths.length && scannedPaths.length === expected.size
    const passed = complete && failures.length === 0 && expected.size > 0
    return {
      view: view.proposal?.id ?? 'formal',
      coverage: acceptance ? 'acceptance' : paths ? 'partial' : 'full',
      requestedPaths,
      expectedPaths: [...expected].sort(),
      scannedPaths,
      missingPaths,
      skippedPaths,
      failures,
      complete,
      passed,
      inputRevision: digest([...expected].map((p) => [p, view.revision(p)])),
      status: !expected.size ? 'empty' : passed ? 'passed' : 'failed',
    }
  }
}

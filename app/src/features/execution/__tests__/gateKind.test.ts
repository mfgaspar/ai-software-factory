import { describe, expect, it } from 'vitest'
import { gateDocPath, gateKind } from '../gateKind'

describe('gateKind', () => {
  it('treats only the clarify gate as Q&A', () => {
    expect(gateKind('clarify-gate').clarify).toBe(true)
    expect(gateKind('review-plan').clarify).toBe(false)
    expect(gateKind('review-assessment').title).toBe('Bug assessment')
    expect(gateKind('custom-gate').doc).toBeNull()
  })

  it('finds the reviewed document from changed files, then the message', () => {
    const plan = gateKind('review-plan')
    expect(gateDocPath(plan, [{ path: 'specs/a/spec.md' }, { path: 'specs/a/plan.md' }], null)).toBe('specs/a/plan.md')
    expect(gateDocPath(plan, [], 'Review specs/a/plan.md before tasks.')).toBe('specs/a/plan.md')
    expect(gateDocPath(plan, [], 'Review it')).toBeNull()
  })
})

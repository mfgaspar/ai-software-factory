import { describe, expect, it } from 'vitest'
import { gateDocPath, gateKind, gateReviewEffects } from '../gateKind'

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

  it.each([
    ['abort', 'Rejecting aborts the run.'],
    ['skip', 'Rejecting skips this step and continues the run.'],
    ['retry', 'Rejecting retries this step.'],
  ])('describes the configured %s effect without guessing', (onReject, reject) => {
    expect(gateReviewEffects(onReject, null)).toEqual({
      approve: 'Approving continues the run.',
      reject,
    })
  })

  it('names an unambiguous next step and omits rejection effects without workflow evidence', () => {
    expect(gateReviewEffects('abort', 'Plan')).toEqual({
      approve: 'Approving continues the run to Plan.',
      reject: 'Rejecting aborts the run.',
    })
    expect(gateReviewEffects(null, null)).toEqual({
      approve: 'Approving continues the run.',
      reject: null,
    })
  })
})

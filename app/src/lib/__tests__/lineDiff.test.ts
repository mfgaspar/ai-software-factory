import { expect, it } from 'vitest'
import { lineDiff } from '@/lib/lineDiff'

it('lineDiff marks added and removed lines', () => {
  expect(lineDiff('a\nb\nc', 'a\nc\nd')).toEqual([
    { op: 'same', text: 'a' },
    { op: 'del', text: 'b' },
    { op: 'same', text: 'c' },
    { op: 'add', text: 'd' },
  ])
})

it('lineDiff of identical text is all same', () => {
  expect(lineDiff('a\nb', 'a\nb').every((line) => line.op === 'same')).toBe(true)
})

it('lineDiff treats empty text as no lines', () => {
  expect(lineDiff('', 'a\nb')).toEqual([
    { op: 'add', text: 'a' },
    { op: 'add', text: 'b' },
  ])
  expect(lineDiff('a', '')).toEqual([{ op: 'del', text: 'a' }])
})

it('lineDiff stays fast on 5000 lines', () => {
  const before = Array.from({ length: 5000 }, (_, i) => `line ${i}`)
  const after = before.filter((_, i) => i % 50 !== 7)
  after[0] = 'changed first'
  after.push('changed last')
  const started = performance.now()
  const result = lineDiff(before.join('\n'), after.join('\n'))
  expect(performance.now() - started).toBeLessThan(2000)
  expect(result.filter((line) => line.op === 'del')).toHaveLength(101)
  expect(result.filter((line) => line.op === 'add')).toHaveLength(2)
})

it('lineDiff falls back to remove-all then add-all beyond the budget', () => {
  const before = Array.from({ length: 6000 }, (_, i) => `a${i}`).join('\n')
  const after = Array.from({ length: 6000 }, (_, i) => `b${i}`).join('\n')
  const result = lineDiff(before, after)
  expect(result).toHaveLength(12000)
  expect(result[0].op).toBe('del')
  expect(result[11999].op).toBe('add')
})

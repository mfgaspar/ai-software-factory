export type DiffLine = { op: 'same' | 'add' | 'del'; text: string }

/** Largest middle section (lines before × lines after) compared with the LCS table. */
const CELL_BUDGET = 30_000_000

const lines = (text: string) => (text === '' ? [] : text.split('\n'))

/**
 * A line diff of two texts (longest common subsequence on lines). The common head and tail
 * are peeled off first, so a small edit in a big document is cheap; when what is left is
 * still beyond the budget, it is shown as all removed then all added.
 */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = lines(before)
  const b = lines(after)
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++

  const midA = a.slice(head, a.length - tail)
  const midB = b.slice(head, b.length - tail)
  return [
    ...a.slice(0, head).map((text): DiffLine => ({ op: 'same', text })),
    ...diffMiddle(midA, midB),
    ...a.slice(a.length - tail).map((text): DiffLine => ({ op: 'same', text })),
  ]
}

function diffMiddle(a: string[], b: string[]): DiffLine[] {
  const replaced = (): DiffLine[] => [
    ...a.map((text): DiffLine => ({ op: 'del', text })),
    ...b.map((text): DiffLine => ({ op: 'add', text })),
  ]
  if (a.length === 0 || b.length === 0) return replaced()
  if (a.length * b.length > CELL_BUDGET || Math.min(a.length, b.length) >= 0xffff) return replaced()

  // table[i][j] = length of the LCS of a[i..] and b[j..]
  const width = b.length + 1
  const table = new Uint16Array((a.length + 1) * width)
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] =
        a[i] === b[j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
    }
  }
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ op: 'same', text: a[i] })
      i++
      j++
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      out.push({ op: 'del', text: a[i++] })
    } else {
      out.push({ op: 'add', text: b[j++] })
    }
  }
  while (i < a.length) out.push({ op: 'del', text: a[i++] })
  while (j < b.length) out.push({ op: 'add', text: b[j++] })
  return out
}

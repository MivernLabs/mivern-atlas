import { expect, test } from 'bun:test'
import { candidatesInGaps } from '../../src/guidance/pack-sections/candidate-gaps.ts'

test('assigns each candidate to the gap that holds it', () => {
  expect(
    candidatesInGaps(
      [1, 3, 5, 7, 9],
      [
        { after: -1, before: 4 },
        { after: 6, before: 8 },
        { after: 8, before: 20 },
      ],
    ),
  ).toEqual([[1, 3], [7], [9]])
})

// A scan that starts over for each gap reads every candidate once per gap.
test('reads each candidate a bounded number of times', () => {
  const count = 5000
  const lines = Array.from({ length: count }, (_, index) => index * 4 + 2)
  let reads = 0

  const candidates = new Proxy(lines, {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads += 1

      return Reflect.get(target, key, receiver)
    },
  })

  const gaps = lines.map((_, index) => ({
    after: index * 4,
    before: index * 4 + 4,
  }))

  expect(candidatesInGaps(candidates, gaps).flat()).toEqual(lines)
  expect(reads).toBeLessThanOrEqual(4 * count)
})

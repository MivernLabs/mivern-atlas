import { expect, test } from 'bun:test'
import { packToggles, sectionKey } from '../../src/guidance/index.ts'

test.each([
  ['ŉ', 'ʼn'],
  ['և', 'ԵՒ'],
  ['ᲀ', 'в'],
  ['ᲁ', 'д'],
  ['ᲂ', 'о'],
  ['ᲃ', 'с'],
  ['ᲄ', 'т'],
  ['ᲅ', 'т'],
  ['ᲆ', 'ъ'],
  ['ᲇ', 'ѣ'],
  ['ᲈ', 'ꙋ'],
  ['ẚ', 'aʾ'],
  ['ﬓ', 'մն'],
  ['ﬔ', 'մե'],
  ['ﬕ', 'մի'],
  ['ﬖ', 'վն'],
  ['ﬗ', 'մխ'],
  ['\u{1C89}', '\u{1C8A}'],
])('folds %s and %s to the same section key', (a, b) => {
  expect(sectionKey(a)).toBe(sectionKey(b))
})

test('collapses Unicode whitespace and removes only FEFF among format characters', () => {
  expect(sectionKey(' A\u00a0\u0085B\t')).toBe('a b')
  expect(sectionKey('A\ufeffB')).toBe('ab')
  expect(sectionKey('A\u200bB')).toBe('a\u200bb')
  expect(sectionKey('I')).not.toBe(sectionKey('ı'))
})

test('does not copy the index as it adds repeated headings', () => {
  const count = 2048
  const repeated = '## Same\n\n'.repeat(count)
  const iterate = Array.prototype[Symbol.iterator]
  let copied = 0

  // An array spread reads every previous index through this iterator.
  Array.prototype[Symbol.iterator] = function () {
    if (this.length > 1 && this[0] === 0 && this.at(-1) === this.length - 1)
      copied += this.length

    return iterate.call(this)
  }

  try {
    const result = packToggles(repeated, [
      { heading: 'Same', occurrence: count + 1 },
    ])

    expect(result.unresolved).toMatchObject([{ reason: 'out-of-range', count }])
  } finally {
    Array.prototype[Symbol.iterator] = iterate
  }

  expect(copied).toBeLessThanOrEqual(2 * count)
})

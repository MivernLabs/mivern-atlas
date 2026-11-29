import { expect, test } from 'bun:test'
import { brandColor, supportsTrueColor } from '../../src/terminal/index.ts'

test('brand color detects truecolor and otherwise uses ANSI blue', () => {
  const terminal = { isTTY: true }

  for (const COLORTERM of ['truecolor', '24bit']) {
    expect(supportsTrueColor({ COLORTERM, TERM: 'xterm-256color' })).toBe(true)

    expect(
      brandColor(terminal, { COLORTERM, TERM: 'xterm-256color' })?.('■'),
    ).toBe('\x1b[38;2;115;133;255m■\x1b[39m')
  }

  for (const COLORTERM of ['', '256color', 'TRUECOLOR']) {
    expect(supportsTrueColor({ COLORTERM, TERM: 'xterm-256color' })).toBe(false)

    expect(
      brandColor(terminal, { COLORTERM, TERM: 'xterm-256color' })?.('■'),
    ).toBe('\x1b[34m■\x1b[39m')
  }

  expect(supportsTrueColor({})).toBe(false)

  expect(
    brandColor(terminal, { COLORTERM: 'truecolor', NO_COLOR: '1' }),
  ).toBeUndefined()

  expect(brandColor(terminal, { TERM: 'dumb' })).toBeUndefined()

  expect(
    brandColor(
      { isTTY: false },
      { FORCE_COLOR: '1', TERM: 'xterm-256color' },
    )?.('■'),
  ).toBe('\x1b[34m■\x1b[39m')
})

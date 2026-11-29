import { expect, test } from 'bun:test'
import {
  mark,
  renderLines,
  renderStatusLine,
  toned,
  type OutputLine,
} from '../../src/output/index.ts'
import { createStyle, terminalSymbols } from '../../src/terminal/index.ts'

const lines: OutputLine[] = [
  toned('success', [
    mark('verb', 'Selected'),
    ' ',
    mark('pack', 'core@1.2.0'),
    '.',
  ]),
  '',
  [
    '  Run ',
    mark('command', 'atlas sync'),
    ' from ',
    mark('path', 'my project'),
    '.',
  ],
  toned('warning', [
    mark('verb', 'Kept'),
    ' ',
    mark('skill', 'review-check'),
    ' at ',
    mark('path', 'old-copy'),
    '.',
  ]),
  toned('error', 'Could not install.'),
  toned('info', 'Try again.'),
  'Kept copy.\n  git rm -r -- old-copy',
]

const plain =
  'Selected core@1.2.0.\n\n  Run atlas sync from my project.\nKept review-check at old-copy.\nCould not install.\nTry again.\nKept copy.\n  git rm -r -- old-copy'

test('renders marked and plain lines with their original whitespace', () => {
  expect(renderLines(lines)).toBe(plain)
  expect(renderLines([])).toBe('')
})

test('forced color styles content and tones without changing the plain output', () => {
  const style = createStyle({ isTTY: false }, { FORCE_COLOR: '1' })
  const colored = lines.map((line) => renderStatusLine(line, style)).join('\n')

  const { ok, fail, info } = terminalSymbols()

  expect(colored.split('\n')).toEqual([
    `\x1b[32m${ok}\x1b[39m \x1b[32mSelected\x1b[39m \x1b[1mcore@1.2.0\x1b[22m.`,
    '',
    '  Run \x1b[34matlas sync\x1b[39m from \x1b[36mmy project\x1b[39m.',
    '\x1b[33m!\x1b[39m \x1b[33mKept\x1b[39m \x1b[1mreview-check\x1b[22m at \x1b[36mold-copy\x1b[39m.',
    `\x1b[31m${fail}\x1b[39m Could not install.`,
    `\x1b[2m${info}\x1b[22m Try again.`,
    'Kept copy.',
    '  git rm -r -- old-copy',
  ])

  expect(Bun.stripANSI(colored)).toBe(
    lines.map((line) => renderStatusLine(line, createStyle({}, {}))).join('\n'),
  )
})

import { expect, test } from 'bun:test'
import { mark, renderLines, type OutputLine } from '../../src/output/index.ts'
import { createStyle } from '../../src/terminal/index.ts'

const lines: OutputLine[] = [
  [mark('success', 'Selected'), ' ', mark('pack', 'core@1.2.0'), '.'],
  '',
  [
    '  Run ',
    mark('command', 'atlas sync'),
    ' from ',
    mark('path', 'my project'),
    '.',
  ],
  'Kept copy.\n  git rm -r -- old-copy',
]

const plain =
  'Selected core@1.2.0.\n\n  Run atlas sync from my project.\nKept copy.\n  git rm -r -- old-copy'

test('renders marked and plain lines with their original whitespace', () => {
  expect(renderLines(lines)).toBe(plain)
  expect(renderLines([])).toBe('')
})

test('forced color changes only the ANSI codes of marked lines', () => {
  const style = createStyle({ isTTY: false }, { FORCE_COLOR: '1' })
  const colored = renderLines(lines, style)

  expect(colored).toContain('\x1b[32mSelected\x1b[39m')
  expect(colored).toContain('\x1b[1mcore@1.2.0\x1b[22m')
  expect(colored).toContain('\x1b[34matlas sync\x1b[39m')
  expect(colored).toContain('\x1b[36mmy project\x1b[39m')
  expect(Bun.stripANSI(colored)).toBe(plain)
})

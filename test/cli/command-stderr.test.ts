import { expect, test } from 'bun:test'
import { commandStderr } from '../support/command-stderr.ts'

test('only operation commands strip their enclosing report', () => {
  const warning = '\x1b[33m!\x1b[39m Check this.\n'
  const text = `\x1b[34m■\x1b[39m atlas 0.2.0 · 1 pack pinned · 16 hosts\n${warning}\x1b[34m■\x1b[39m done in 0.05 s\n`
  expect(commandStderr(text, ['sync'])).toBe(warning)
  expect(commandStderr(text, ['sync', '--dry-run'])).toBe(text)
  expect(commandStderr(text, ['doctor'])).toBe(text)
  expect(commandStderr(warning, ['init'])).toBe(warning)
})

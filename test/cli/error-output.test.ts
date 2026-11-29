import { expect, test } from 'bun:test'
import { renderError } from '../../src/cli/error-output.ts'
import { AtlasError } from '../../src/errors/index.ts'
import { mark } from '../../src/output/index.ts'
import { createStyle, terminalSymbols } from '../../src/terminal/index.ts'

test('renders an error with optional details and preserves its plain message', () => {
  const error = new AtlasError('usage', 'Unknown command "ad".', {
    why: 'The command is unavailable.',
    suggestions: ['add'],
    next: [['Run ', mark('command', 'atlas --help'), ' to list commands.']],
  })
  const symbols = terminalSymbols()
  const plain = renderError(error, createStyle({}, { NO_COLOR: '1' }))
  const colored = renderError(error, createStyle({}, { FORCE_COLOR: '1' }))

  expect(plain).toBe(
    [
      `${symbols.fail} Unknown command "ad".`,
      '  Did you mean add?',
      '  The command is unavailable.',
      `  ${symbols.next} Run atlas --help to list commands.`,
    ].join('\n'),
  )
  expect(colored).toContain('\x1b[34matlas --help\x1b[39m')
  expect(colored).toContain('\x1b[31mUnknown command "ad".\x1b[39m')
  expect(Bun.stripANSI(colored)).toBe(plain)
  expect(error.message).toContain('Run atlas --help to list commands.')
  expect(error.code).toBe('usage')
})

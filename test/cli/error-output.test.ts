import { expect, test } from 'bun:test'
import { cli } from '../support/cli.ts'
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
      '  [usage]',
    ].join('\n'),
  )

  expect(colored).toContain('\x1b[34matlas --help\x1b[39m')
  expect(colored).toContain('\x1b[31mUnknown command "ad".\x1b[39m')
  expect(colored).toEndWith('\x1b[2m[usage]\x1b[22m')
  expect(Bun.stripANSI(colored)).toBe(plain)
  expect(error.message).toContain('Run atlas --help to list commands.')
  expect(error.code).toBe('usage')
})

test('indents the continuation lines of a multi-line step under its text', () => {
  const error = new AtlasError(
    'skill-line-endings',
    'Skill "checkout" differs.',
    {
      next: [
        [
          'After you delete the copy, sync reinstalls it.',
          '\n',
          'To delete the copy, run:',
          '\n',
          mark('command', '  rm -r /work/copy'),
        ],
        'Then run atlas sync.',
      ],
    },
  )

  const symbols = terminalSymbols()
  const plain = renderError(error, createStyle({}, { NO_COLOR: '1' }))
  const colored = renderError(error, createStyle({}, { FORCE_COLOR: '1' }))
  const step = ' '.repeat(2 + Bun.stringWidth(symbols.next) + 1)

  expect(plain).toBe(
    [
      `${symbols.fail} Skill "checkout" differs.`,
      `  ${symbols.next} After you delete the copy, sync reinstalls it.`,
      `${step}To delete the copy, run:`,
      `${step}  rm -r /work/copy`,
      `  ${symbols.next} Then run atlas sync.`,
      '  [skill-line-endings]',
    ].join('\n'),
  )

  expect(Bun.stripANSI(colored)).toBe(plain)
})

test.each([
  [['doctor', '--jsn'], 'Unknown option --jsn.'],
  [['update', '--json'], '--json requires --dry-run for atlas update.'],
  [
    ['skill', 'remove', 'review', '--path', 'src'],
    'atlas skill remove does not take --path.',
  ],
  [['add', 'react', '--path'], 'Option --path needs a value.'],
  [['add', 'react', '--path', '--color'], 'Option --path needs a value.'],
  [['doctor', '--json=false'], 'Option --json takes no value.'],
  [['-xv'], 'Unknown option -x.'],
  [
    ['scope', 'list', '--scope', 'user'],
    'atlas scope list does not take --scope.\n  Per-path scopes apply only to the current project.\n',
  ],
  [
    ['--home', 'x'],
    'atlas does not take --home.\n  --scope and --home apply to project and user profile commands.\n',
  ],
] as const)(
  'reports usage errors for %j in both color modes',
  (args, message) => {
    const plain = runError(args, false)
    const colored = runError(args, true)

    expect(plain.exitCode).toBe(2)
    expect(plain.stdout.toString()).toBe('')
    expect(plain.stderr.toString()).toContain(message)
    expect(plain.stderr.toString()).toEndWith('  [usage]\n')
    expect(colored.stderr.toString()).toContain('\x1b[31m')

    expect(Bun.stripANSI(colored.stderr.toString())).toBe(
      plain.stderr.toString(),
    )
  },
)

function runError(args: readonly string[], color: boolean) {
  return Bun.spawnSync([process.execPath, cli, ...args], {
    env: {
      ...process.env,
      FORCE_COLOR: color ? '1' : '0',
      NO_COLOR: color ? '' : '1',
    },
  })
}

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
// eslint-disable-next-line import-x/no-extraneous-dependencies -- Use the emulator pinned by @inquirer/testing.
import { Terminal } from '@xterm/headless'
import { removeFixtures } from '../support/cli.ts'
import {
  pickerFixture,
  runPickerPty,
  sendAfterPrompt,
} from '../support/cli-picker.ts'
import { updateFixture } from '../support/update-picker.ts'

afterEach(removeFixtures)

const ptyTest = test.skipIf(process.platform === 'win32')

function openScreen(stderr: string, columns: number): string[] {
  const screen = Bun.stripANSI(stderr.split('\x1b[?25l')[0]!)
  const lines = screen.split('\n')

  expect(lines.every((line) => Bun.stringWidth(line) <= columns)).toBe(true)
  expect(screen).toContain('esc/ctrl+c cancel')

  return lines
}

for (const [columns, rows, choices] of [
  [80, 24, 18],
  [40, 17, 7],
] as const) {
  ptyTest(
    `add shows ${choices} whole choice rows at ${columns} columns`,
    async () => {
      const result = await runPickerPty(pickerFixture(), ['add'], {
        columns,
        rows,
        onFrame: sendAfterPrompt('\x03'),
      })

      expect(result.code).toBe(130)
      const screen = openScreen(result.stderr, columns)
      const start = screen.indexOf('  Bundled') + 1

      const end = screen.findIndex(
        (line, index) => index >= start && line.trim() === '',
      )

      const list = screen.slice(start, end)

      expect(start).toBeGreaterThan(0)
      expect(list).toHaveLength(choices)

      expect(
        list.every((line) => /^.{2}[◯◉] [\w-]+ +\d+\.\d+\.\d+/.test(line)),
      ).toBe(true)

      expect(list[0]).toContain('…')

      expect(
        screen
          .slice(end + 1)
          .map((line) => line.trim())
          .join(' '),
      ).toContain('Scoping, delegating, verifying and handing off agent work')
    },
  )

  ptyTest(
    `update aligns four one-line choices across groups at ${columns} columns`,
    async () => {
      const result = await runPickerPty(updateFixture(), ['update', '-i'], {
        columns,
        rows,
        onFrame: sendAfterPrompt('\x03'),
      })

      expect(result.code).toBe(130)
      const screen = openScreen(result.stderr, columns)
      const start = screen.indexOf('  Project root') + 1

      const end = screen.findIndex(
        (line, index) => index >= start && line.trim() === '',
      )

      const list = screen.slice(start, end)

      expect(start).toBeGreaterThan(0)
      expect(list).toHaveLength(5)

      expect(list.filter((line) => line.startsWith('  Scope'))).toEqual([
        '  Scope web',
      ])

      const packRows = list.filter((line) => /[◯◉]/.test(line))

      expect(packRows).toHaveLength(4)

      const versions = packRows.map((line) =>
        line.search(/\d+\.\d+\.\d+ → \d+\.\d+\.\d+/),
      )

      expect(new Set(versions).size).toBe(1)
      expect(versions[0]).toBeGreaterThan(0)

      expect(
        screen
          .slice(end + 1)
          .map((line) => line.trim())
          .join(' '),
      ).toContain(
        '+ Spacing within functions, Files and folders ~ Scope and compatibility, Design and ownership and 8 more',
      )
    },
  )
}

async function remainingScreen(trace: string): Promise<string> {
  const terminal = new Terminal({
    cols: 40,
    rows: 24,
    allowProposedApi: true,
    convertEol: true,
  })

  try {
    await new Promise<void>((resolve) => terminal.write(trace, resolve))
    const { active } = terminal.buffer

    return Array.from({ length: active.length }, (_, row) =>
      active.getLine(row)?.translateToString(true),
    ).join('\n')
  } finally {
    terminal.dispose()
  }
}

ptyTest(
  'scrolls the whole update picker at 40x24 without orphaned titles',
  async () => {
    const project = updateFixture()
    const { cwd, run } = project
    const longName = 'a-really-long-pack-name-for-tests'
    const local = join(cwd, 'catalog', longName)

    mkdirSync(local)
    writeFileSync(join(local, '1.0.0.md'), '# Before\n')
    writeFileSync(join(local, '1.0.1.md'), '# After\n')

    expect(run('add', `team/${longName}@1.0.0`, 'typescript@1.0.0').code).toBe(
      0,
    )

    expect(
      run('add', 'team/notes@1.0.0', 'team/patch@1.0.0', '--path', 'web').code,
    ).toBe(0)

    const services = 'services/long-scope-folder-name'
    mkdirSync(join(cwd, services), { recursive: true })
    mkdirSync(join(cwd, 'docs'))

    expect(
      run('add', 'core@1.0.0', `team/${longName}@1.0.0`, '--path', services)
        .code,
    ).toBe(0)

    expect(
      run(
        'add',
        'core@1.0.0',
        'typescript@1.0.0',
        'team/notes@1.0.0',
        '--path',
        'docs',
      ).code,
    ).toBe(0)

    const result = await runPickerPty(project, ['update', '-i'], {
      columns: 40,
      rows: 24,
      onFrame: sendAfterPrompt('j'.repeat(17) + '\x1b'),
    })

    expect(result.code).toBe(130)
    expect(result.stdout).toBe('')
    const trace = Bun.stripANSI(result.stderr)

    expect(trace).toContain('Scope services/long-scope-folder-name')
    expect(trace).toContain('Scope docs')

    expect(trace).toMatch(/› ◉ team\/a-really-[^\n]+… 1\.0\.0 → 1\.0\.1 patch/)

    expect(trace).toMatch(/› ◉ core 1\.0\.0 → 1\.2\.0 minor/)
    expect(trace.match(/^› [◯◉]/gm)).toHaveLength(13)

    expect(await remainingScreen(result.stderr)).not.toContain(
      '? Choose pack pins',
    )
  },
)

ptyTest(
  'caps an add fallback paragraph and keeps its version on the scrolling screen',
  async () => {
    const project = pickerFixture()
    const { cwd, run } = project
    const local = join(cwd, 'catalog', 'a-really-long-pack-name-for-tests')
    const bundled = JSON.parse(run('packs', '--json').stdout) as unknown[]

    mkdirSync(local, { recursive: true })

    writeFileSync(
      join(local, '1.0.0.md'),
      '# Notes\n\n' +
        'Read the detailed catalog instructions. '.repeat(35) +
        'Never display this end marker.\n',
    )

    expect(run('source', 'add', 'team', 'catalog').code).toBe(0)

    const result = await runPickerPty(project, ['add'], {
      columns: 40,
      rows: 24,
      onFrame: sendAfterPrompt('j'.repeat(bundled.length) + '\x1b'),
    })

    expect(result.code).toBe(130)
    const final = Bun.stripANSI(result.stderr.split('\x1b[?25l').at(-2)!)
    const lines = final.split('\n')
    const blank = lines.findIndex((line) => line.trim() === '')
    const help = lines.findIndex((line) => line.startsWith('↑↓ move'))
    const detail = lines.slice(blank + 1, help)

    expect(final).toMatch(/› ◯ team\/a-really-long[^\n]+… 1\.0\.0/)
    expect(blank).toBeGreaterThan(0)
    expect(detail).toHaveLength(4)
    expect(detail[0]).toStartWith('  Read')
    expect(detail.at(-1)).toEndWith('…')
    expect(final).not.toContain('Never display this end marker.')
    expect(await remainingScreen(result.stderr)).not.toContain('? Choose packs')
  },
)

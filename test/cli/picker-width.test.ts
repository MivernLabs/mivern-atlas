import { afterEach, expect, test } from 'bun:test'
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
  [80, 24, 13],
  [40, 17, 6],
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

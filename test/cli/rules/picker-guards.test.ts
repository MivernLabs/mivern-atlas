import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { removeFixtures } from '../../support/cli.ts'
import {
  pickerFixture,
  runPickerPty,
  sendAfterPrompt,
  snapshotPicks,
} from '../../support/cli-picker.ts'
import { rulesPickerFixture } from '../../support/rules-picker.ts'

const ptyTest = test.skipIf(process.platform === 'win32')
const args = ['rules', '-i']

afterEach(removeFixtures)

ptyTest(
  'retains an ambiguous entry and locks only the rows it names',
  async () => {
    const project = rulesPickerFixture()
    const manifest = join(project.cwd, 'atlas.json')
    const before = JSON.parse(snapshotPicks(project.cwd)[0]!)

    writeFileSync(
      manifest,
      JSON.stringify({
        ...before,
        disabled: { 'team/notes': ['Example'] },
      }),
    )

    const result = await runPickerPty(project, args, {
      onFrame: sendAfterPrompt('ajja\r'),
    })

    const screen = Bun.stripANSI(result.stderr)

    expect(result.code).toBe(0)

    expect(
      screen.match(/Disabled section "Example" matches 2 sections/g),
    ).toHaveLength(1)

    expect(screen).toContain('◉ Example (1) (locked)')
    expect(screen).toContain('◉ Example (2) (locked)')

    expect(JSON.parse(snapshotPicks(project.cwd)[0]!).disabled).toEqual({
      'team/notes': ['Example'],
      'team/review': ['Checklist'],
    })
  },
)

ptyTest(
  'rejects a changed manifest after Enter and keeps the other edit',
  async () => {
    const project = rulesPickerFixture()
    let changed: string[] | undefined

    const result = await runPickerPty(project, args, {
      onFrame: sendAfterPrompt(' \r', () => {
        expect(
          project.run('rules', 'disable', 'team/review', 'Checklist').code,
        ).toBe(0)

        changed = snapshotPicks(project.cwd)
      }),
    })

    expect(result.code).toBe(1)

    expect(Bun.stripANSI(result.stderr)).toContain(
      'atlas.json changed while the picker was open.',
    )

    expect(changed).toEqual(snapshotPicks(project.cwd))
  },
)

ptyTest('skips the prompt when the target has no pack sections', async () => {
  const project = pickerFixture()

  writeFileSync(join(project.cwd, 'atlas.json'), '{"schema":2,"packs":{}}')
  const before = snapshotPicks(project.cwd)
  const result = await runPickerPty(project, args)

  expect(result.code).toBe(0)

  expect(Bun.stripANSI(result.stdout)).toContain(
    'Nothing changed. No pack sections to toggle.',
  )

  expect(result.stderr).toBe('')
  expect(snapshotPicks(project.cwd)).toEqual(before)
})

ptyTest(
  'closing the terminal cancels a picker with exit code 129',
  async () => {
    const project = rulesPickerFixture()
    const before = snapshotPicks(project.cwd)
    const result = await runPickerPty(project, args, { hangup: true })

    expect(Bun.stripANSI(result.stderr)).toContain('esc/ctrl+c cancel')
    expect(result.code).toBe(129)
    expect(snapshotPicks(project.cwd)).toEqual(before)
  },
)

for (const flag of [undefined, '--color', '--no-color'] as const) {
  ptyTest(
    `respects ${flag ?? 'NO_COLOR'} when NO_COLOR and FORCE_COLOR are both set`,
    async () => {
      const project = rulesPickerFixture()

      const result = await runPickerPty(
        project,
        flag ? [...args, flag] : args,
        {
          env: { NO_COLOR: '1', FORCE_COLOR: '1' },
          onFrame: sendAfterPrompt('\r'),
        },
      )

      expect(result.code).toBe(0)
      expect(result.stderr).not.toContain('Warning: The')

      if (flag === '--color') expect(result.stderr).toContain('\x1b[34m')
      else expect(result.stderr).not.toMatch(/\x1b\[[0-9;]*m/)
    },
  )
}

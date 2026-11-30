import { unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { removeFixtures } from '../support/cli.ts'
import {
  pickerFixture,
  runPickerPty,
  snapshotPicks,
} from '../support/cli-picker.ts'

afterEach(removeFixtures)

const ptyTest = test.skipIf(process.platform === 'win32')

ptyTest(
  'bare add asks to initialize a missing project or profile before listing',
  async () => {
    const project = pickerFixture({ initialize: false })

    for (const flags of [[], ['--scope', 'user']]) {
      const result = await runPickerPty(project, ['add', ...flags])

      expect(result.code).toBe(1)
      expect(result.stdout).toBe('')
      const stderr = Bun.stripANSI(result.stderr)
      expect(stderr).toContain('Missing .atlas directory.')

      expect(stderr).toContain(
        flags.length ? 'atlas init --scope user' : 'atlas init',
      )

      expect(stderr).not.toContain('Choose packs')
    }
  },
)

ptyTest('skips the picker when every pack is already selected', async () => {
  const project = pickerFixture()

  const packs = JSON.parse(project.run('packs', '--json').stdout) as {
    name: string
    selected: boolean
  }[]

  expect(
    project.run(
      'add',
      ...packs.filter(({ selected }) => !selected).map(({ name }) => name),
    ).code,
  ).toBe(0)

  const before = snapshotPicks(project.cwd)

  const result = await runPickerPty(project, ['add'])

  expect(result.code).toBe(0)

  expect(Bun.stripANSI(result.stdout)).toContain(
    'All available packs are already selected.',
  )

  expect(result.stderr).toBe('')
  expect(snapshotPicks(project.cwd)).toEqual(before)
})

test('bare add rejects --jsn without suggesting --json', () => {
  const result = pickerFixture().run('add', '--jsn')

  expect(result.code).toBe(2)
  expect(result.stderr).toContain('Unknown option --jsn.')
  expect(result.stderr).not.toContain('--json')
})

ptyTest(
  'bare add reports a missing manifest in an initialized directory',
  async () => {
    const project = pickerFixture()
    unlinkSync(join(project.cwd, 'atlas.json'))

    const result = await runPickerPty(project, ['add'])
    const stderr = Bun.stripANSI(result.stderr)

    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')

    expect(stderr).toContain(
      'Missing atlas.json. Run atlas init in the project root.',
    )

    expect(stderr).not.toContain('Choose packs')
  },
)

ptyTest(
  'bare add --json points a terminal user to the JSON catalog',
  async () => {
    const result = await runPickerPty(pickerFixture(), ['add', '--json'])
    const stderr = Bun.stripANSI(result.stderr)

    expect(result.code).toBe(2)
    expect(result.stdout).toBe('')
    expect(stderr).toContain('atlas add cannot be combined with --json.')
    expect(stderr).toContain('Run atlas packs --json')
    expect(stderr).not.toContain('Choose packs')
  },
)

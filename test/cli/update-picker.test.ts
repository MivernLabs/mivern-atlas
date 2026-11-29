import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { render } from '@inquirer/testing'
import { updatePicker } from '../../src/cli/pickers/update.ts'
import {
  createProject,
  prepareInteractiveUpdate,
} from '../../src/project/index.ts'
import { createStyle, pick, PickerCancelled } from '../../src/terminal/index.ts'
import { removeFixtures } from '../support/cli.ts'
import {
  pickerFixture,
  runPickerPty,
  sendAfterPrompt,
  snapshotPicks,
} from '../support/cli-picker.ts'

afterEach(removeFixtures)

function updateFixture() {
  const project = pickerFixture()
  const { cwd, run } = project
  const notes = join(cwd, 'catalog', 'notes')

  mkdirSync(notes, { recursive: true })
  mkdirSync(join(cwd, 'web'))

  writeFileSync(
    join(notes, '1.0.0.md'),
    '# Notes\n\n## Check\nKeep the old document.\n',
  )

  writeFileSync(
    join(notes, '2.0.0.md'),
    '# Notes\n\n## Check\nReview the new document.\n',
  )

  expect(run('source', 'add', 'team', 'catalog').code).toBe(0)
  expect(run('add', 'team/notes@1.0.0').code).toBe(0)
  expect(run('add', 'core@1.0.0').code).toBe(0)
  expect(run('add', 'core@1.1.0', '--path', 'web').code).toBe(0)

  return project
}

async function renderUpdate(cwd: string) {
  const session = await prepareInteractiveUpdate(createProject(cwd), {})

  const prompt = await render(
    pick<(typeof session.updates)[number]>,
    updatePicker(
      'Choose pack pins',
      session.updates,
      createStyle({}, {}),
      'project',
    ),
  )

  return { session, prompt }
}

test('defaults to minor updates and lets Enter apply an exact scoped choice', async () => {
  const { cwd } = updateFixture()
  const before = snapshotPicks(cwd)
  const { session, prompt } = await renderUpdate(cwd)
  const screen = prompt.getScreen()

  expect(screen).toMatch(/◉ core +1\.0\.0 → 1\.2\.0 +minor/)
  expect(screen).toMatch(/◯ team\/notes +1\.0\.0 → 2\.0\.0 +major/)
  expect(screen).toContain('Scope web')
  expect(screen).toContain('bundled')
  expect(screen).toContain('sections')
  expect(snapshotPicks(cwd)).toEqual(before)

  for (const key of ['space', 'a', 'i', 'j', 'j', 'space', 'k']) {
    prompt.events.keypress(key)
    await prompt.nextRender()
  }

  prompt.events.keypress('enter')
  const chosen = await prompt.answer

  expect(chosen.map(({ before, folder }) => [before.name, folder])).toEqual([
    ['core', 'web'],
  ])

  await session.apply(new Set(chosen), undefined)
  const manifest = JSON.parse(snapshotPicks(cwd)[0]!)

  expect(manifest.packs.core).toBe('1.0.0')
  expect(manifest.packs['team/notes'].version).toBe('1.0.0')
  expect(manifest.scopes.web.packs.core).toBe('1.2.0')
  expect(snapshotPicks(cwd)[2]).toBe(before[2])
  expect(snapshotPicks(cwd)[3]).not.toBe(before[3])
})

for (const key of [{ name: 'escape' }, { name: 'c', ctrl: true }]) {
  test(`update prompt cancels on ${key.name} before any write`, async () => {
    const { cwd } = updateFixture()
    const before = snapshotPicks(cwd)
    const { prompt } = await renderUpdate(cwd)

    prompt.events.keypress(key)
    await expect(prompt.answer).rejects.toBeInstanceOf(PickerCancelled)
    expect(snapshotPicks(cwd)).toEqual(before)
  })
}

test('update -i rejects a pipe and --yes with commands to run instead', () => {
  const { run } = pickerFixture()
  const piped = run('update', '-i')
  expect(piped.code).toBe(2)
  expect(piped.stdout).toBe('')

  expect(piped.stderr).toContain(
    'atlas update -i needs an interactive terminal.',
  )

  expect(piped.stderr).toContain(
    'Run atlas update to update every pack, or atlas update core typescript to update some.',
  )

  const yes = run('update', '-i', '--yes')
  expect(yes.code).toBe(2)
  expect(yes.stderr).toContain('Run atlas update to update without prompting.')
})

const ptyTest = test.skipIf(process.platform === 'win32')

ptyTest(
  'update -i writes prompt frames to stderr and reports applied and held pins',
  async () => {
    const project = updateFixture()

    const result = await runPickerPty(project, ['update', '-i'], {
      onFrame: sendAfterPrompt(' \r', () => {
        expect(existsSync(join(project.cwd, '.atlas', '.write-lock'))).toBe(
          false,
        )
      }),
    })

    expect(result.code).toBe(0)
    expect(result.stderr).toContain('?')

    expect(Bun.stripANSI(result.stderr)).toContain(
      'Choose pack pins to update in the project',
    )

    expect(Bun.stripANSI(result.stdout)).toContain(
      'Updated 1 pack pin and synced guidance.',
    )

    expect(Bun.stripANSI(result.stdout)).toContain(
      'Held back  team/notes 1.0.0 (2.0.0 available, major)',
    )

    expect(result.stdout).not.toContain('cancel')
    expect(result.stderr).not.toContain('Held back')
  },
)

ptyTest(
  'filter and title match the requested scope and the picker skips current pins',
  async () => {
    const project = updateFixture()

    const result = await runPickerPty(
      project,
      ['update', '-i', '--path', 'web'],
      {
        onFrame: sendAfterPrompt('\r'),
      },
    )

    expect(result.code).toBe(0)

    expect(Bun.stripANSI(result.stderr)).toContain(
      'Choose pack pins to update in scope web',
    )

    expect(result.stderr).not.toContain('Project root')

    const current = await runPickerPty(project, [
      'update',
      '-i',
      '--path',
      'web',
    ])

    expect(current.code).toBe(0)

    expect(Bun.stripANSI(current.stdout)).toBe(
      '· Selected packs are current in the configured sources.\n',
    )

    expect(current.stderr).toBe('')
  },
)

ptyTest(
  'update -i names the personal profile and leaves the project alone',
  async () => {
    const project = updateFixture()
    const before = snapshotPicks(project.cwd)
    const profile = ['--scope', 'user', '--home', project.home]
    expect(project.run('init', ...profile).code).toBe(0)
    expect(project.run('add', 'core@1.0.0', ...profile).code).toBe(0)

    const result = await runPickerPty(project, ['update', '-i', ...profile], {
      onFrame: sendAfterPrompt('\r'),
    })

    expect(result.code).toBe(0)

    expect(Bun.stripANSI(result.stderr)).toContain(
      'Choose pack pins to update in the personal profile',
    )

    expect(snapshotPicks(project.cwd)).toEqual(before)

    const manifest = JSON.parse(
      readFileSync(join(project.home, '.atlas', 'atlas.json'), 'utf8'),
    )

    expect(manifest.packs.core).toBe('1.2.0')
  },
)

for (const key of ['\x1b', '\x03']) {
  ptyTest(
    `update -i cancellation byte ${key.charCodeAt(0)} exits 130`,
    async () => {
      const project = updateFixture()
      const before = snapshotPicks(project.cwd)

      const result = await runPickerPty(project, ['update', '-i'], {
        onFrame: sendAfterPrompt(key),
      })

      expect(result.code).toBe(130)
      expect(result.stdout).toBe('')
      expect(result.stderr).toContain('\x1b[?25h')
      expect(snapshotPicks(project.cwd)).toEqual(before)
    },
  )
}

ptyTest(
  'refuses to apply after atlas.json changes while the picker waits',
  async () => {
    const project = updateFixture()
    const before = snapshotPicks(project.cwd)
    const replacement = '{"incomplete":'
    const path = join(project.cwd, 'atlas.json')

    const result = await runPickerPty(project, ['update', '-i'], {
      onFrame: sendAfterPrompt('\r', () => writeFileSync(path, replacement)),
    })

    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')

    expect(Bun.stripANSI(result.stderr)).toContain(
      'atlas.json changed while the picker was open. Run atlas update -i again.',
    )

    expect(snapshotPicks(project.cwd)).toEqual([
      replacement,
      ...before.slice(1),
    ])

    expect(existsSync(join(project.cwd, '.atlas', '.write-lock'))).toBe(false)
  },
)

for (const [label, flags, options] of [
  ['CI', [], { env: { CI: 'true' } }],
  ['a dumb terminal', [], { env: { TERM: 'dumb' } }],
  ['--json', ['--json'], {}],
  ['--no-input', ['--no-input'], {}],
  ['stdin from /dev/null', [], { stdinPipe: true }],
] as const) {
  ptyTest(
    `update -i returns code 2 without a prompt with ${label}`,
    async () => {
      const result = await runPickerPty(
        pickerFixture(),
        ['update', '-i', ...flags],
        options,
      )

      expect(result.code).toBe(2)
      expect(result.stdout).toBe('')

      expect(result.stderr).toContain(
        'atlas update -i needs an interactive terminal.',
      )

      expect(result.stderr).not.toContain('Choose pack pins')
    },
  )
}

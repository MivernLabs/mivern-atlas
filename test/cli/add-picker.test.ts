import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { render } from '@inquirer/testing'
import { addPicker } from '../../src/cli/pickers/add.ts'
import { addPacks, createProject, listPacks } from '../../src/project/index.ts'
import { createStyle, pick, PickerCancelled } from '../../src/terminal/index.ts'
import { removeFixtures } from '../support/cli.ts'
import {
  pickerFixture,
  runPickerPty,
  sendAfterPrompt,
  snapshotPicks,
} from '../support/cli-picker.ts'
import { setup } from '../support/cli-progress.ts'

afterEach(removeFixtures)

async function renderAdd(cwd: string) {
  const project = createProject(cwd)

  const { packs, sources } = await listPacks(project, {
    folder: undefined,
    offline: false,
  })

  return render(
    pick<string>,
    addPicker('Choose packs', packs, sources, createStyle({}, {})),
  )
}

test('starts with only existing packs checked and keeps them checked through bulk shortcuts', async () => {
  const { cwd, run } = pickerFixture()
  const catalog = join(cwd, 'catalog', 'notes')
  mkdirSync(catalog, { recursive: true })
  writeFileSync(join(catalog, '1.0.0.md'), '# Notes\n')
  expect(run('source', 'add', 'aaa', 'catalog').code).toBe(0)
  const before = snapshotPicks(cwd)
  const prompt = await renderAdd(cwd)
  const screen = prompt.getScreen()

  expect(screen).toContain('Bundled')
  expect(screen).toMatch(/◯ agent-workflow +1\.\d+\.\d+ +Scoping, delegating/)

  expect(screen).toMatch(/◉ core +1\.\d+\.\d+ +.* \(selected\)/)

  for (const key of ['a', 'i', '4', 'space']) {
    prompt.events.keypress(key)
    await prompt.nextRender()

    if (key === 'a') expect(prompt.getScreen()).toContain('◉ agent-workflow')
    if (key === 'i') expect(prompt.getScreen()).toContain('◯ agent-workflow')
    if (key === '4')
      expect(prompt.getScreen()).toContain('This pack is already selected.')
  }

  const all = await listPacks(createProject(cwd), {
    folder: undefined,
    offline: false,
  })

  for (let index = 1; index < all.packs.length; index += 1) {
    prompt.events.keypress('j')
    await prompt.nextRender()
  }

  expect(prompt.getScreen()).toContain('aaa · catalog')
  expect(prompt.getScreen()).toContain('› ◯ aaa/notes')
  prompt.events.keypress('space')
  await prompt.nextRender()

  prompt.events.keypress('enter')
  const answer = await prompt.answer

  expect(answer).toEqual(['agent-workflow', 'core', 'aaa/notes'])
  expect(snapshotPicks(cwd)).toEqual(before)

  await addPacks(
    createProject(cwd),
    answer.filter((name) => name !== 'core'),
  )

  const manifest = JSON.parse(snapshotPicks(cwd)[0]!)

  expect(Object.keys(manifest.packs).sort()).toEqual([
    'aaa/notes',
    'agent-workflow',
    'core',
  ])
})

for (const key of [{ name: 'escape' }, { name: 'c', ctrl: true }]) {
  test(`add prompt cancels on ${key.name} before any write`, async () => {
    const { cwd } = pickerFixture()
    const before = snapshotPicks(cwd)
    const prompt = await renderAdd(cwd)

    prompt.events.keypress('space')
    await prompt.nextRender()
    prompt.events.keypress(key)
    await expect(prompt.answer).rejects.toBeInstanceOf(PickerCancelled)
    expect(snapshotPicks(cwd)).toEqual(before)
  })
}

test('bare add exits 2 without a TTY and suggests commands for scripts', () => {
  const project = pickerFixture()
  const before = snapshotPicks(project.cwd)
  const result = project.run('add')

  expect(result.code).toBe(2)
  expect(result.stdout).toBe('')

  expect(result.stderr).toContain(
    'Run atlas add <pack>... to select packs or atlas packs to list them.',
  )

  expect(snapshotPicks(project.cwd)).toEqual(before)
})

const ptyTest = test.skipIf(process.platform === 'win32')

ptyTest(
  'adds two choices at once and writes all prompt frames to stderr',
  async () => {
    const project = pickerFixture()

    const result = await runPickerPty(project, ['add'], {
      onFrame: sendAfterPrompt('12\r'),
    })

    expect(result.code).toBe(0)

    expect(Bun.stripANSI(result.stderr)).toContain(
      'Choose packs to add to the project',
    )

    expect(Bun.stripANSI(result.stdout)).toContain(
      'Selected 2 packs and synced guidance.',
    )

    expect(result.stdout).not.toContain('cancel')
    expect(result.stderr).not.toContain('Selected 2 packs')
    const manifest = JSON.parse(snapshotPicks(project.cwd)[0]!)

    expect(Object.keys(manifest.packs).sort()).toEqual([
      'agent-workflow',
      'cloudflare-workers',
      'core',
    ])
  },
)

ptyTest('shows the target scope and can add the same pack there', async () => {
  const project = pickerFixture()
  mkdirSync(join(project.cwd, 'web'))

  const result = await runPickerPty(project, ['add', '--path', 'web'], {
    onFrame: sendAfterPrompt('4\r'),
  })

  expect(result.code).toBe(0)

  expect(Bun.stripANSI(result.stderr)).toContain(
    'Choose packs to add to scope web',
  )

  expect(Bun.stripANSI(result.stdout)).toContain(
    ' for web and synced guidance.',
  )

  const manifest = JSON.parse(snapshotPicks(project.cwd)[0]!)

  expect(Object.keys(manifest.packs)).toEqual(['core'])
  expect(Object.keys(manifest.scopes.web.packs)).toEqual(['core'])
})

ptyTest('shows the personal target and leaves project pins alone', async () => {
  const project = pickerFixture()
  const before = snapshotPicks(project.cwd)
  const profile = ['--scope', 'user', '--home', project.home]
  expect(project.run('init', ...profile).code).toBe(0)

  const result = await runPickerPty(project, ['add', ...profile], {
    onFrame: sendAfterPrompt('1\r'),
  })

  expect(result.code).toBe(0)

  expect(Bun.stripANSI(result.stderr)).toContain(
    'Choose packs to add to the personal profile',
  )

  expect(snapshotPicks(project.cwd)).toEqual(before)

  const manifest = JSON.parse(
    readFileSync(join(project.home, '.atlas', 'atlas.json'), 'utf8'),
  )

  expect(manifest.packs['agent-workflow']).toBeDefined()
})

ptyTest(
  'lists GitHub packs with the spinner before drawing the catalog',
  async () => {
    const project = pickerFixture()
    const probe = setup()
    const path = join(project.cwd, 'atlas.json')
    const manifest = JSON.parse(readFileSync(path, 'utf8'))

    manifest.sources = { team: { repo: 'acme/guidance', ref: 'a'.repeat(40) } }
    writeFileSync(path, JSON.stringify(manifest))
    const before = snapshotPicks(project.cwd)

    const result = await runPickerPty(project, ['add'], {
      preload: probe.preload,
      env: { GH_TOKEN: 'fixture-token' },
      onFrame: sendAfterPrompt('\r'),
    })

    expect(result.code).toBe(0)
    const trace = Bun.stripANSI(result.stderr)
    expect(trace).toContain('Listing packs from github.com/acme/guidance')

    expect(trace.indexOf('Listing packs')).toBeLessThan(
      trace.indexOf('Choose packs'),
    )

    expect(Bun.stripANSI(result.stdout)).toBe('· No packs added.\n')
    expect(existsSync(join(project.cwd, '.atlas', 'cache'))).toBe(false)
    expect(snapshotPicks(project.cwd)).toEqual(before)
  },
)

for (const cancel of ['\x1b', '\x03']) {
  ptyTest(
    `add cancellation byte ${cancel.charCodeAt(0)} exits 130`,
    async () => {
      const project = pickerFixture()
      const before = snapshotPicks(project.cwd)

      const result = await runPickerPty(project, ['add'], {
        onFrame: sendAfterPrompt(cancel),
      })

      expect(result.code).toBe(130)
      expect(result.stdout).toBe('')
      expect(result.stderr).toContain('\x1b[?25h')
      expect(snapshotPicks(project.cwd)).toEqual(before)
    },
  )
}

for (const [label, flags, options] of [
  ['CI', [], { env: { CI: 'true' } }],
  ['a dumb terminal', [], { env: { TERM: 'dumb' } }],
  ['--no-input', ['--no-input'], {}],
  ['stdin from /dev/null', [], { stdinPipe: true }],
] as const) {
  ptyTest(
    `bare add returns code 2 without a prompt with ${label}`,
    async () => {
      const result = await runPickerPty(
        pickerFixture(),
        ['add', ...flags],
        options,
      )

      expect(result.code).toBe(2)
      expect(result.stdout).toBe('')

      expect(result.stderr).toContain(
        'atlas add without pack names needs an interactive terminal',
      )

      expect(result.stderr).not.toContain('Choose packs')
    },
  )
}

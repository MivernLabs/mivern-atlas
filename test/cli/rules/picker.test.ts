import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { render } from '@inquirer/testing'
import {
  createProject,
  prepareInteractiveRules,
  type RuleChoice,
} from '../../../src/project/index.ts'
import {
  pickGrouped,
  PickerCancelled,
  terminalSymbols,
} from '../../../src/terminal/index.ts'
import { shellArgument } from '../../support/index.ts'
import { removeFixtures } from '../../support/cli.ts'
import {
  pickerFixture,
  runPickerPty,
  sendAfterPrompt,
  snapshotPicks,
} from '../../support/cli-picker.ts'
import { rulesPickerFixture as setup } from '../../support/rules-picker.ts'

const first = 'team/notes'
const args = ['rules', '-i']
const { checked, unchecked } = terminalSymbols()

afterEach(removeFixtures)

async function open(
  project: ReturnType<typeof setup>,
  target: 'root' | 'path' | 'user' = 'root',
) {
  const context = createProject(
    project.cwd,
    target === 'user' ? 'user' : 'project',
    target === 'user' ? project.home : undefined,
  )

  const session = await prepareInteractiveRules(
    context,
    target === 'path' ? 'web' : undefined,
  )

  const groups = session.groups.map(({ pack, sections }) => ({
    title: pack,
    choices: sections.map((value) => ({
      name: value.heading,
      suffix:
        value.occurrence === undefined ? undefined : ` (${value.occurrence})`,
      value,
      checked: value.checked,
      locked: value.locked,
    })),
  }))

  const prompt = await render(pickGrouped<RuleChoice>, {
    title: 'Choose enabled sections',
    groups,
    summary(checked) {
      const { file, budgets } = session.measure(checked)

      return budgets.length
        ? budgets
            .map(({ bytes, limit }) => `${bytes} of ${limit} bytes`)
            .join('\n')
        : `${file.bytes} bytes`
    },
  })

  return { prompt, session }
}

function profileManifest(project: ReturnType<typeof setup>) {
  return JSON.parse(readFileSync(project.profile, 'utf8'))
}

test('Space changes the numbered section and the projected bytes', async () => {
  const project = setup()
  const { cwd, run } = project
  const before = snapshotPicks(cwd)
  const { prompt, session } = await open(project)
  const baseline = JSON.parse(run('rules', '--json').stdout).budgets[0].bytes
  const opening = prompt.getScreen()

  expect(opening).toContain(`${checked} Example (1)`)
  expect(opening).toContain(`${unchecked} Example (2)`)
  expect(opening).toContain(`${baseline} of 32768 bytes`)
  expect(opening).not.toContain('Gone')

  for (const key of ['space', 'j', 'space']) {
    prompt.events.keypress(key)
    await prompt.nextRender()
  }

  const staged = prompt.getScreen()

  expect(staged).toContain(`${unchecked} Example (1)`)
  expect(staged).toContain(`${checked} Example (2)`)
  expect(staged).not.toContain(`${baseline} of 32768 bytes`)
  expect(snapshotPicks(cwd)).toEqual(before)

  prompt.events.keypress('enter')
  expect((await session.apply(await prompt.answer)).changed).toBe(2)
  const after = JSON.parse(run('rules', '--json').stdout).budgets[0].bytes

  expect(staged).toContain(`${after} of 32768 bytes`)

  expect(JSON.parse(snapshotPicks(cwd)[0]!).disabled[first]).toEqual([
    { heading: 'Example', occurrence: 1 },
    'Gone',
  ])

  expect(snapshotPicks(cwd)[3]).toBe(before[3])
})

for (const target of ['path', 'user'] as const) {
  test(`a toggles only the active pack in the ${target} target`, async () => {
    const project = setup()
    const before = snapshotPicks(project.cwd)
    const personal = profileManifest(project)
    const { prompt, session } = await open(project, target)

    prompt.events.keypress('a')
    await prompt.nextRender()
    expect(prompt.getScreen()).toContain(`${unchecked} Example (1)`)
    expect(prompt.getScreen()).toContain(`${unchecked} Example (2)`)
    expect(prompt.getScreen()).toContain(`${checked} Checklist`)
    prompt.events.keypress('enter')

    expect((await session.apply(await prompt.answer)).changed).toBe(2)
    const after = snapshotPicks(project.cwd)

    const disabled =
      target === 'path'
        ? JSON.parse(after[0]!).scopes.web.disabled
        : profileManifest(project).disabled

    expect(disabled).toEqual({
      [first]: [
        { heading: 'Example', occurrence: 1 },
        { heading: 'Example', occurrence: 2 },
      ],
    })

    expect(after[2]).toBe(before[2])

    if (target === 'path') expect(profileManifest(project)).toEqual(personal)
    else expect(after).toEqual(before)
  })
}

test('a toggles the pack back on and Enter preserves the files', async () => {
  const project = setup()
  const before = snapshotPicks(project.cwd)
  const { prompt, session } = await open(project, 'path')

  for (const key of ['a', 'a']) {
    prompt.events.keypress(key)
    await prompt.nextRender()
  }

  prompt.events.keypress('enter')
  expect((await session.apply(await prompt.answer)).changed).toBe(0)
  expect(snapshotPicks(project.cwd)).toEqual(before)
})

for (const key of [{ name: 'escape' }, { name: 'c', ctrl: true }]) {
  test(`the rules prompt cancels on ${key.name}`, async () => {
    const project = setup()
    const before = snapshotPicks(project.cwd)
    const { prompt } = await open(project)

    prompt.events.keypress('space')
    await prompt.nextRender()
    prompt.events.keypress(key)
    await expect(prompt.answer).rejects.toBeInstanceOf(PickerCancelled)
    expect(snapshotPicks(project.cwd)).toEqual(before)
  })
}

test('rules -i in a pipe directs scripts to disable and enable', () => {
  const { run } = pickerFixture()
  const result = run(...args)

  expect(result).toMatchObject({ code: 2, stdout: '' })

  expect(result.stderr).toContain(
    'atlas rules -i needs an interactive terminal.',
  )

  expect(result.stderr).toContain(
    'Run atlas rules disable or atlas rules enable',
  )
})

test('rules -i with --json directs scripts to toggle in the same profile', () => {
  const { home, run } = pickerFixture({ initialize: false })
  const profile = join(home, 'profile home')
  mkdirSync(profile)

  const result = run(...args, '--json', '--scope', 'user', '--home', profile)
  const flags = `--scope user --home ${shellArgument(profile)}`

  expect(result).toMatchObject({ code: 2, stdout: '' })

  expect(result.stderr).toContain(
    'atlas rules -i cannot be combined with --json.',
  )

  expect(result.stderr).toContain(
    `Run atlas rules disable ${flags} or atlas rules enable ${flags} to change a section without prompting.`,
  )
})

const ptyTest = test.skipIf(process.platform === 'win32')

ptyTest(
  'Enter syncs the requested scope and reports stale entries only once',
  async () => {
    const project = setup()

    const root = await runPickerPty(project, args, {
      onFrame: sendAfterPrompt(' \r'),
    })

    expect(root.code).toBe(0)

    expect(Bun.stripANSI(root.stderr)).toContain(
      'of 24,000 bytes (Antigravity)',
    )

    expect(Bun.stripANSI(root.stdout)).toContain(
      'Updated 1 section and synced guidance.',
    )

    expect(
      Bun.stripANSI(root.stderr).match(/Disabled section "Gone" is not in/g),
    ).toHaveLength(1)

    const scoped = await runPickerPty(project, [...args, '--path', 'web'], {
      onFrame: sendAfterPrompt('a\r'),
    })

    expect(scoped.code).toBe(0)

    expect(Bun.stripANSI(scoped.stderr)).toContain(
      'Choose enabled sections in scope web',
    )

    expect(Bun.stripANSI(scoped.stdout)).toContain(
      'Updated 2 sections and synced guidance.',
    )

    const personal = await runPickerPty(project, [...args, '--scope', 'user'], {
      onFrame: sendAfterPrompt('a\r'),
    })

    expect(personal.code).toBe(0)

    expect(Bun.stripANSI(personal.stderr)).toContain(
      'Choose enabled sections in the personal profile',
    )

    expect(Bun.stripANSI(personal.stderr)).toMatch(/\n[\d,]+ bytes\n/)
    expect(Bun.stripANSI(personal.stderr)).not.toContain('of 32,768 bytes')

    expect(Bun.stripANSI(personal.stdout)).toContain(
      'Updated 2 sections and synced guidance.',
    )
  },
)

for (const [key, code, output] of [
  ['\r', 0, 'Nothing changed.'],
  ['\x1b', 130, ''],
  ['\x03', 130, ''],
] as const) {
  ptyTest(
    `rules -i exits ${code} after key ${JSON.stringify(key)} without writing`,
    async () => {
      const project = setup()
      const before = snapshotPicks(project.cwd)

      const result = await runPickerPty(project, args, {
        onFrame: sendAfterPrompt(key),
      })

      expect(result.code).toBe(code)
      expect(Bun.stripANSI(result.stdout).trim()).toContain(output)
      expect(snapshotPicks(project.cwd)).toEqual(before)
    },
  )
}

ptyTest(
  'keeps occurrence numbers visible when it clips long headings',
  async () => {
    const project = setup('Repeat this heading across more than forty columns')

    const result = await runPickerPty(project, args, {
      columns: 40,
      rows: 24,
      onFrame: sendAfterPrompt('\r'),
    })

    expect(result.code).toBe(0)
    const screen = Bun.stripANSI(result.stderr)

    expect(screen).toMatch(/◉ Repeat this heading[^\n]* \(1\)/)
    expect(screen).toMatch(/◯ Repeat this heading[^\n]* \(2\)/)
  },
)

import { afterEach, expect, test } from 'bun:test'
import { commandWord, portablePath } from '../../src/files/index.ts'
import { guidanceDigest } from '../../src/lock/index.ts'
import { renderLine } from '../../src/output/index.ts'
import { createProject, doctorProject } from '../../src/project/index.ts'
import { childEnvironment } from '../support/index.ts'
import {
  cli,
  fixture,
  put,
  read,
  removeFixtures,
  run,
} from '../support/scopes.ts'

afterEach(removeFixtures)

const review = '# Review\n\n## Examples\n\nOne.\n\n## Examples\n\nTwo.\n'

function project(disabled: unknown, scoped: unknown) {
  const cwd = fixture()
  put(cwd, 'team/review/1.0.0.md', review)
  put(cwd, 'apps/web/placeholder', '')

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      sources: { team: './team' },
      packs: {
        core: '1.2.0',
        'team/review': { version: '1.0.0', sha256: guidanceDigest(review) },
      },
      disabled,
      scopes: { 'apps/web': { packs: { react: '1.0.0' }, disabled: scoped } },
    }),
  )

  return cwd
}

const stale = () =>
  project(
    {
      core: ['Spacing within funcs', 'Tests'],
      'team/review': ['Examples'],
    },
    { react: [{ heading: 'Remote data', occurrence: 2 }, 'Removed heading'] },
  )

const expected = [
  {
    file: 'atlas.json',
    problem:
      'Disabled section "Spacing within funcs" is not in core@1.2.0. The closest heading in core@1.2.0 is "Spacing within functions".',
    action: `atlas rules enable core 'Spacing within funcs'`,
  },
  {
    file: 'atlas.json',
    problem:
      'Disabled section "Examples" matches 2 sections in team/review@1.0.0, so Atlas renders both. To disable a specific section, clear the entry and run atlas rules disable with --occurrence.',
    action: 'atlas rules enable team/review Examples',
  },
  {
    file: 'apps/web',
    problem:
      'Disabled section "Remote data" (2) is not in react@1.0.0, which has 1 section with that heading.',
    action:
      "atlas rules enable react --occurrence 2 --path=apps/web 'Remote data'",
  },
  {
    file: 'apps/web',
    problem: 'Disabled section "Removed heading" is not in react@1.0.0.',
    action: "atlas rules enable react --path=apps/web 'Removed heading'",
  },
]

test('sync warns on stderr about entries the pinned version cannot resolve', () => {
  const cwd = stale()
  const synced = run(cwd, 'sync')

  expect(synced.code).toBe(0)
  expect(synced.stdout).not.toContain('Disabled section')

  for (const { file, problem, action } of expected) {
    const scope = file === 'apps/web' ? 'apps/web: ' : ''

    expect(synced.stderr).toContain(`${scope}${problem} ${action}`)
  }

  expect(synced.stderr).not.toContain('"Tests"')
})

test('doctor warns per stale entry and prints the command that clears it', () => {
  const cwd = stale()
  expect(run(cwd, 'sync').code).toBe(0)

  const doctor = run(cwd, 'doctor', '--json')
  expect(doctor.code).toBe(0)

  const rows = (
    JSON.parse(doctor.stdout) as {
      file: string
      level: string
      message: string
      action?: string
    }[]
  ).filter(({ message }) => message.includes('Disabled section'))

  expect(rows).toEqual(
    expected.map(({ file, problem, action }) => ({
      ok: true,
      file,
      level: 'warn',
      message: `${problem} ${action}`,
      action,
    })),
  )

  expect(run(cwd, 'doctor').stdout).toContain(
    `→ atlas rules enable core 'Spacing within funcs'`,
  )
})

test('doctor uses the requested platform for stale disabled section advice', async () => {
  const cwd = project({ core: ['Old\theading'] }, undefined)
  const diagnostics = await doctorProject(createProject(cwd), 'win32')

  const stale = diagnostics.find(({ message }) =>
    renderLine(message).includes('Disabled section "Old'),
  )

  expect(renderLine(stale?.action ?? [])).toBe(
    'Atlas prints no command for a value with a hidden or control character. Remove the disabled entry from atlas.json.',
  )
})

test('doctor passes one check per scope whose entries resolve', () => {
  const cwd = project(
    {
      core: ['Tests'],
      'team/review': [{ heading: 'examples', occurrence: 2 }],
    },
    { react: ['Remote data'] },
  )

  const synced = run(cwd, 'sync')
  expect(synced.code).toBe(0)
  expect(synced.stderr).not.toContain('Disabled section')

  const doctor = run(cwd, 'doctor', '--json')
  expect(doctor.code).toBe(0)

  const rows = JSON.parse(doctor.stdout) as {
    file: string
    level: string
    message: string
  }[]

  expect(
    rows
      .filter(({ message }) => message.startsWith('Disabled sections'))
      .map(({ file, level }) => [file, level]),
  ).toEqual([
    ['atlas.json', 'ok'],
    ['apps/web', 'ok'],
  ])

  expect(
    rows
      .filter(({ message }) => message.startsWith('Generated guidance'))
      .map(({ file, level, message }) => [file, level, message]),
  ).toEqual([
    [
      'apps/web/AGENTS.md',
      'ok',
      'Generated guidance matches the rules and pins.',
    ],
    ['AGENTS.md', 'ok', 'Generated guidance matches the rules and pins.'],
  ])
})

test('keeps --home in the personal fix command', () => {
  const home = fixture()

  put(
    home,
    '.atlas/atlas.json',
    JSON.stringify({
      schema: 2,
      hosts: ['codex'],
      packs: { core: '1.2.0' },
      disabled: { core: ['Gone'] },
    }),
  )

  const scope = ['--scope', 'user', '--home', home]
  const synced = run(home, 'sync', ...scope)
  const fix = `atlas rules enable core --scope user --home=${commandWord(portablePath(home))} Gone`

  expect(synced.code).toBe(0)

  expect(synced.stderr).toContain(
    `Disabled section "Gone" is not in core@1.2.0. ${fix}`,
  )

  expect(run(home, 'doctor', ...scope).stdout).toContain(`→ ${fix}`)
})

test('escapes control and line separator characters in warnings', () => {
  const cwd = project(
    { core: ['Bad\u0085\u2028\u2029\u007f\u001b[31m'] },
    undefined,
  )

  const { stderr } = run(cwd, 'sync')

  expect(stderr).toContain(
    'Disabled section "Bad\\u0085\\u2028\\u2029\\u007f\\u001b[31m" is not in core@1.2.0.',
  )
})

const windowsTest = test.skipIf(process.platform !== 'win32')

windowsTest(
  'uses a manual fix for dashed headings with hidden characters',
  () => {
    const headings = [
      '-Bad\u2028section',
      '-Bad\u202esection',
      '-Bad\u007fsection',
    ]

    const cwd = project({ core: headings }, undefined)
    const home = fixture()
    const env = childEnvironment({ HOME: home, USERPROFILE: home })
    const sync = Bun.spawnSync([process.execPath, cli, 'sync'], { cwd, env })

    const doctor = Bun.spawnSync([process.execPath, cli, 'doctor'], {
      cwd,
      env,
    })

    expect(sync.exitCode).toBe(0)
    expect(doctor.exitCode).toBe(0)

    for (const output of [sync.stderr.toString(), doctor.stdout.toString()]) {
      expect(
        output.match(/Remove the disabled entry from atlas\.json\./g),
      ).toHaveLength(3)

      expect(output).not.toContain('atlas rules enable')

      for (const heading of headings) {
        const character = heading.charAt(4)
        const escaped = character.charCodeAt(0).toString(16).padStart(4, '0')

        expect(output).toContain(`-Bad\\u${escaped}section`)
        expect(output).not.toContain(character)
      }
    }
  },
)

test('prints a quoted option terminator and heading for a stale entry starting with a dash', () => {
  expectPastedStaleStep('-Old section', '"-Old section"')
})

windowsTest(
  'PowerShell passes dashed headings with colons through a wrapper intact',
  () => {
    for (const heading of ['-a\\b:c', '-a~b:c']) {
      expectPastedStaleStep(heading, `'${heading}'`, true)
    }
  },
)

function expectPastedStaleStep(
  heading: string,
  word: string,
  powerShellOnly = false,
) {
  const cwd = project({ core: [heading] }, undefined)
  const home = fixture()

  const env = childEnvironment({
    HOME: home,
    USERPROFILE: home,
    ATLAS_TEST_BUN: process.execPath,
    ATLAS_TEST_CLI: cli,
  })

  const sync = Bun.spawnSync([process.execPath, cli, 'sync'], { cwd, env })
  expect(sync.exitCode).toBe(0)

  const step = `atlas rules enable core "--" ${word}`
  expect(sync.stderr.toString()).toContain(step)

  const doctor = Bun.spawnSync([process.execPath, cli, 'doctor'], { cwd, env })
  expect(doctor.stdout.toString()).toContain(step)

  const manifest = read(cwd, 'atlas.json')

  const commands = powerShellOnly
    ? [powerShellPasteCommand(step)]
    : pasteCommands(cwd, step)

  for (const command of commands) {
    put(cwd, 'atlas.json', manifest)
    const enabled = Bun.spawnSync(command, { cwd, env })
    expect(enabled.stderr.toString()).toBe('')
    expect(enabled.exitCode).toBe(0)
    expect(JSON.parse(read(cwd, 'atlas.json')).disabled).toBeUndefined()
  }
}

function pasteCommands(cwd: string, step: string): string[][] {
  if (process.platform !== 'win32') {
    const atlas = 'atlas() { "$ATLAS_TEST_BUN" "$ATLAS_TEST_CLI" "$@"; }'

    return [['/bin/sh', '-c', `${atlas}\n${step}`]]
  }

  const args = step.slice('atlas '.length)
  put(cwd, 'toggle.cmd', `@"%ATLAS_TEST_BUN%" "%ATLAS_TEST_CLI%" ${args}\r\n`)

  return [powerShellPasteCommand(step), ['cmd.exe', '/d', '/c', 'toggle.cmd']]
}

function powerShellPasteCommand(step: string): string[] {
  const powerShell = [
    'function atlas { & $env:ATLAS_TEST_BUN $env:ATLAS_TEST_CLI @args }',
    step,
    'exit $LASTEXITCODE',
  ].join('\n')

  const encoded = Buffer.from(powerShell, 'utf16le').toString('base64')

  return [
    'powershell.exe',
    '-NoProfile',
    '-NonInteractive',
    '-EncodedCommand',
    encoded,
  ]
}

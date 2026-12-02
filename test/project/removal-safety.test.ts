import { afterEach, expect, spyOn, test } from 'bun:test'
import { commandWord, portablePath } from '../../src/files/index.ts'
import { guidanceDigest } from '../../src/lock/index.ts'
import { createProject, syncProject } from '../../src/project/index.ts'
import { childEnvironment } from '../support/child-environment.ts'
import {
  cli,
  fixture,
  put,
  read,
  removeFixtures,
  run,
} from '../support/scopes.ts'

afterEach(removeFixtures)

function project(markdown: string, disabled?: string[]) {
  const cwd = fixture()
  put(cwd, 'team/review/1.0.0.md', markdown)

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      sources: { team: './team' },
      packs: {
        'team/review': { version: '1.0.0', sha256: guidanceDigest(markdown) },
      },
      ...(disabled === undefined
        ? {}
        : { disabled: { 'team/review': disabled } }),
    }),
  )

  return cwd
}

const fallback =
  'Atlas could not remove the disabled sections of team/review@1.0.0 without changing the sections it keeps, so it renders the whole pack.'

test.each([
  [
    'a heading that would join a list',
    '## Keep\n- item\n## Skip\n  ## Later\nBody.\n',
  ],
  [
    'a link whose first definition is in a dropped section',
    '## Skip\nSee [docs].\n\n[docs]: https://old.example/ok\n\n## Usage\nRead [docs] first.\n\n[docs]: https://other.example/\n',
  ],
  [
    'a link definition in a dropped section',
    '## Keep\n\nSee [ref].\n\n## Skip\n\n[ref]: https://example.com\n',
  ],
])(
  'renders the whole pack and warns when removing would change %s',
  (_case, markdown) => {
    const whole = project(markdown)
    expect(run(whole, 'sync').code).toBe(0)

    const cwd = project(markdown, ['Skip'])
    const synced = run(cwd, 'sync')

    expect(synced.code).toBe(0)
    expect(synced.stderr).toContain(`! ${fallback}`)
    expect(read(cwd, 'AGENTS.md')).toBe(read(whole, 'AGENTS.md'))

    const doctor = run(cwd, 'doctor')

    expect(doctor.code).toBe(0)
    expect(doctor.stdout).toContain(fallback)
    expect(doctor.stdout).not.toContain('Disabled sections resolve')

    const [pack] = (
      JSON.parse(run(cwd, 'rules', '--json').stdout) as {
        items: { sections?: { enabled: boolean }[] }[]
      }
    ).items

    expect(pack!.sections!.every(({ enabled }) => enabled)).toBe(true)
  },
)

test('keeps trailing spaces in a kept code block that ends the pack', () => {
  const cwd = project('## Keep\n\n    code  \n## Skip\nBody\n', ['Skip'])
  const synced = run(cwd, 'sync')

  expect(synced.code).toBe(0)
  expect(synced.stderr).not.toContain('could not remove')
  expect(read(cwd, 'AGENTS.md')).toContain('\n    code  \n<!-- atlas:end -->')
})

test('sync never parses the sections of a pack without disabled entries', async () => {
  const marker = 'Only-in-this-pack-7f3a'
  const cwd = project(`# Review\n\n## One\n\n${marker}\n\n## Two\n\nMore.\n`)
  const render = spyOn(Bun.markdown, 'render')

  try {
    await syncProject(createProject(cwd))

    expect(
      render.mock.calls.filter(([text]) => String(text).includes(marker)),
    ).toEqual([])
  } finally {
    render.mockRestore()
  }

  expect(read(cwd, 'AGENTS.md')).toContain(marker)
})

test('prints --home in the profile fix command', () => {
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

  const cwd = fixture()
  const scope = ['--scope', 'user', '--home', home]
  const fix = `atlas rules enable core --scope user --home=${commandWord(portablePath(home))} Gone`
  const synced = run(cwd, 'sync', ...scope)

  expect(synced.code).toBe(0)
  expect(synced.stderr).toContain(fix)
  expect(synced.stderr).not.toContain('~/.atlas/atlas.json')
  expect(run(cwd, 'doctor', ...scope).stdout).toContain(`→ ${fix}`)
})

test('omits --home for the default profile fix command', () => {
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

  const synced = Bun.spawnSync(
    [process.execPath, cli, 'sync', '--scope', 'user'],
    {
      cwd: fixture(),
      env: childEnvironment({
        HOME: home,
        USERPROFILE: home,
        CODEX_HOME: '',
        COPILOT_HOME: '',
      }),
    },
  )

  expect(synced.exitCode).toBe(0)

  expect(synced.stderr.toString()).toContain(
    'atlas rules enable core --scope user Gone',
  )
})

test.each(['```ts\nunfinished', '<!-- unfinished'])(
  'explains why an unclosed Markdown block prevents safe removal: %s',
  (block) => {
    for (const section of ['Keep', 'Skip']) {
      const markdown = `## Skip\n\nOther.\n\n## Keep\n\n${block}\n`
      const cwd = project(markdown, [section])
      const whole = project(markdown)
      const sync = run(cwd, 'sync')
      const doctor = run(cwd, 'doctor')

      expect(run(whole, 'sync').code).toBe(0)
      expect(sync.code).toBe(0)
      expect(sync.stderr).toContain('because an unclosed Markdown block')
      expect(doctor.stdout).toContain('because an unclosed Markdown block')
      expect(read(cwd, 'AGENTS.md')).toBe(read(whole, 'AGENTS.md'))
    }
  },
)

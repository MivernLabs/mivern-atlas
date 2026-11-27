import {
  symlinkSync,
  existsSync,
  readFileSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { afterEach, test, expect } from 'bun:test'
import {
  homesSupport,
  linkedHomeSupport,
  shownPath,
  withoutAccess,
} from '../support/index.ts'

const { removeFixtures, directory } = homesSupport
const { linkedHome, profile, runner, skill, root } = linkedHomeSupport

afterEach(removeFixtures)

test('a CODEX_HOME spelled through a linked home but resolving outside it is ignored', () => {
  const { real, link } = linkedHome()
  const cwd = directory('atlas-cwd-')
  const outside = directory('atlas-outside-')
  profile(link, ['codex'])
  symlinkSync(outside, join(real, 'escape'), 'dir')

  for (const configured of [join(link, 'escape'), 'escape']) {
    const run = runner(cwd, { CODEX_HOME: configured })
    const synced = run('sync', '--scope', 'user', '--home', link)
    expect(synced.stderr).toBe('')
    expect(synced.code).toBe(0)
    expect(existsSync(join(outside, 'AGENTS.md'))).toBe(false)
    expect(existsSync(join(outside, 'config.toml'))).toBe(false)

    expect(readFileSync(join(real, '.codex/AGENTS.md'), 'utf8')).toContain(
      '<!-- atlas:begin',
    )

    const hosts = run('hosts', '--scope', 'user', '--home', link, '--json')

    expect(JSON.parse(hosts.stdout)).toContainEqual(
      expect.objectContaining({
        id: 'codex',
        instructionFile: join(link, '.codex/AGENTS.md'),
      }),
    )
  }
})

test('a host home through a link inside a linked home cannot reach a reserved .agents path', () => {
  const { real, link } = linkedHome()
  const cwd = directory('atlas-cwd-')
  profile(link, ['codex', 'copilot'])
  mkdirSync(join(real, '.agents'))
  symlinkSync('.agents', join(real, 'linked'), 'dir')

  for (const env of [
    { COPILOT_HOME: 'linked' },
    { CODEX_HOME: join(link, 'linked') },
    { CODEX_HOME: join(link, '.agents/codex') },
  ]) {
    const refused = runner(cwd, env)('sync', '--scope', 'user', '--home', link)
    expect(refused.code).toBe(1)
    expect(refused.stderr).toContain('Refusing reserved destination')
  }

  // A linked .agents folder hides its name from the resolved path.
  rmSync(join(real, 'linked'))
  rmSync(join(real, '.agents'), { recursive: true })
  mkdirSync(join(real, 'dotfiles/agents'), { recursive: true })
  symlinkSync('dotfiles/agents', join(real, '.agents'), 'dir')
  symlinkSync('dotfiles/agents', join(real, 'alias'), 'dir')

  for (const env of [
    { COPILOT_HOME: 'dotfiles/agents' },
    { COPILOT_HOME: join(link, 'alias') },
    { CODEX_HOME: 'alias' },
  ]) {
    const refused = runner(cwd, env)('sync', '--scope', 'user', '--home', link)
    expect(refused.code).toBe(1)
    expect(refused.stderr).toContain('Refusing reserved destination')
  }

  expect(
    existsSync(join(real, 'dotfiles/agents/copilot-instructions.md')),
  ).toBe(false)

  expect(existsSync(join(real, 'dotfiles/agents/AGENTS.md'))).toBe(false)
})

test('a dangling or looping host home outside an explicit home is ignored with a warning', () => {
  const { real, link } = linkedHome()
  const cwd = directory('atlas-cwd-')
  const outside = directory('atlas-outside-')
  profile(link, ['codex', 'copilot'])
  symlinkSync(join(outside, 'missing'), join(outside, 'dangling'))
  symlinkSync('loop', join(outside, 'loop'))

  for (const target of ['dangling', 'loop']) {
    const configured = join(outside, target)

    const run = runner(cwd, {
      CODEX_HOME: configured,
      COPILOT_HOME: configured,
    })

    const synced = run('sync', '--scope', 'user', '--home', link)
    expect(synced.stderr).toBe('')
    expect(synced.code).toBe(0)

    expect(synced.stdout).toContain(
      `Ignored CODEX_HOME ${shownPath(configured)} because it cannot be resolved and is outside the selected home.`,
    )

    expect(synced.stdout).toContain(
      `Ignored COPILOT_HOME ${shownPath(configured)}`,
    )

    expect(readFileSync(join(real, '.codex/AGENTS.md'), 'utf8')).toContain(
      '<!-- atlas:begin',
    )

    expect(
      readFileSync(join(real, '.copilot/copilot-instructions.md'), 'utf8'),
    ).toContain('<!-- atlas:begin')

    const hosts = run('hosts', '--scope', 'user', '--home', link, '--json')
    expect(hosts.code).toBe(0)

    expect(JSON.parse(hosts.stdout)).toContainEqual(
      expect.objectContaining({
        id: 'codex',
        instructionFile: join(link, '.codex/AGENTS.md'),
      }),
    )

    const doctor = run('doctor', '--scope', 'user', '--home', link, '--json')
    expect(doctor.code).toBe(0)

    expect(JSON.parse(doctor.stdout)).toContainEqual(
      expect.objectContaining({
        level: 'warn',
        message: expect.stringContaining('Ignored CODEX_HOME'),
      }),
    )
  }

  // Inside the home an override that cannot be resolved stops the command with its error, as on main.
  symlinkSync('missing', join(real, 'dangling'))
  symlinkSync('inside-loop', join(real, 'inside-loop'))
  skill(cwd)

  const stops = (args: string[]) => {
    for (const [value, code] of [
      ['dangling', 'ENOENT'],
      ['inside-loop', 'ELOOP'],
    ] as const) {
      for (const variable of ['CODEX_HOME', 'COPILOT_HOME']) {
        const refused = runner(cwd, { [variable]: value })(
          ...args,
          '--scope',
          'user',
          '--home',
          link,
        )

        expect(refused.code).toBe(1)
        expect(refused.stdout + refused.stderr).toContain(code)
      }
    }
  }

  stops(['sync'])
  stops(['doctor'])

  // skill add looks at the host homes when the profile does not list its hosts
  // and no default host folder already shows the host.
  writeFileSync(
    join(real, '.atlas/atlas.json'),
    JSON.stringify({ schema: 1, packs: {} }),
  )

  for (const folder of ['.codex', '.copilot'])
    rmSync(join(real, folder), { recursive: true, force: true })
  stops(['skill', 'add', './review-check'])
})

test('a host home spelled through the real path of a linked home is used', () => {
  const { real, link } = linkedHome()
  const cwd = directory('atlas-cwd-')
  skill(cwd)
  const codex = join(real, 'dotfiles/codex')
  mkdirSync(codex, { recursive: true })
  const run = runner(cwd, { CODEX_HOME: codex })
  const scope = ['--scope', 'user', '--home', link]
  const added = run('skill', 'add', './review-check', ...scope)
  expect(added.stderr).toBe('')
  expect(added.stdout).toContain('install:')
  profile(link, ['codex'])
  expect(run('sync', ...scope).code).toBe(0)

  expect(readFileSync(join(codex, 'AGENTS.md'), 'utf8')).toContain(
    '<!-- atlas:begin',
  )

  expect(existsSync(join(real, '.codex/AGENTS.md'))).toBe(false)
})

test.skipIf(root)(
  'a host home under a folder Atlas may not search is ignored',
  () => {
    const home = directory('atlas-plain-home-')
    const cwd = directory('atlas-cwd-')
    const locked = directory('atlas-locked-')
    mkdirSync(join(locked, 'copilot'))
    // Every Windows user may traverse folders, so a missing CODEX_HOME there
    // would resolve through its locked parent. An existing one cannot.
    mkdirSync(join(locked, 'codex'))
    profile(home, ['codex'])

    withoutAccess(locked, () => {
      const run = runner(cwd, {
        COPILOT_HOME: join(locked, 'copilot'),
        CODEX_HOME: join(locked, 'codex'),
      })

      for (const args of [['sync', '--dry-run'], ['sync'], ['doctor']]) {
        const result = run(...args, '--scope', 'user', '--home', home)
        expect(result.stderr).toBe('')
        expect(result.code).toBe(0)
        expect(result.stdout).not.toContain('COPILOT_HOME')

        expect(result.stdout).toContain(
          `Ignored CODEX_HOME ${shownPath(join(locked, 'codex'))} because it cannot be resolved and is outside the selected home.`,
        )
      }

      expect(readFileSync(join(home, '.codex/AGENTS.md'), 'utf8')).toContain(
        '<!-- atlas:begin',
      )
    })
  },
)

test('ignored host home warnings name only selected or detected hosts, with or without a profile', () => {
  const home = directory('atlas-plain-home-')
  const cwd = directory('atlas-cwd-')
  const outside = directory('atlas-outside-')
  symlinkSync(join(outside, 'missing'), join(outside, 'dangling'))
  const dangling = join(outside, 'dangling')
  const run = runner(cwd, { CODEX_HOME: dangling, COPILOT_HOME: dangling })
  const scope = ['--scope', 'user', '--home', home]
  mkdirSync(join(home, '.codex'))
  const doctor = run('doctor', ...scope, '--json')
  expect(doctor.code).toBe(0)

  const messages = JSON.parse(doctor.stdout)
    .map((item: { message: string }) => item.message)
    .join('\n')

  expect(messages).toContain('Ignored CODEX_HOME')
  expect(messages).not.toContain('COPILOT_HOME')
  const preview = run('sync', ...scope, '--dry-run')
  expect(preview.stdout).toContain('Ignored CODEX_HOME')
  expect(preview.stdout).not.toContain('COPILOT_HOME')

  profile(home, ['codex'])
  const synced = run('sync', ...scope)
  expect(synced.code).toBe(0)
  expect(synced.stdout).toContain('Ignored CODEX_HOME')
  expect(synced.stdout).not.toContain('COPILOT_HOME')
})

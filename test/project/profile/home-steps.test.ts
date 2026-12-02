import { join } from 'node:path'
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { createProject, scopeFlags } from '../../../src/project/index.ts'
import {
  childEnvironment,
  homesSupport,
  shellArgument,
  skillsSupport,
} from '../../support/index.ts'

const { test } = homesSupport
const { cli, fixture, homeFixture, run } = skillsSupport

function paste(cwd: string, command: string) {
  const decoy = homeFixture()
  const atlas = `atlas() { ${JSON.stringify(process.execPath)} ${JSON.stringify(cli)} "$@"; }`

  const result = Bun.spawnSync(['/bin/sh', '-c', `${atlas}; ${command}`], {
    cwd,
    env: childEnvironment({
      HOME: decoy,
      USERPROFILE: decoy,
      BUN_RUNTIME_TRANSPILER_CACHE_PATH: '0',
      PATH: '',
      CODEX_HOME: '',
      COPILOT_HOME: '',
    }),
  })

  expect(result.exitCode).toBe(0)
  expect(readdirSync(decoy)).toEqual([])
}

// A personal profile at a home whose path a printed step must quote.
function profile(name: string) {
  const cwd = fixture()
  const home = join(homeFixture(), name)
  mkdirSync(home)
  const scope = ['--scope', 'user', '--home', home]
  expect(run(cwd, 'init', ...scope).code).toBe(0)

  return { cwd, home, scope }
}

function selectHosts(home: string, hosts: string[]) {
  const path = join(home, '.atlas/atlas.json')
  const manifest = JSON.parse(readFileSync(path, 'utf8'))
  writeFileSync(path, JSON.stringify({ ...manifest, hosts }))
}

// Each doctor step that reruns a command repeats --home, so a pasted step
// acts on this profile and not on the default home.
test('doctor repeats the home in the steps that rerun a personal command', () => {
  const { cwd, home, scope } = profile('my home')
  const flags = `--scope user --home ${shellArgument(home)}`
  rmSync(join(home, '.atlas/atlas.lock.json'))
  const missing = run(cwd, 'doctor', ...scope).stdout

  expect(missing).toContain(`Run atlas sync ${flags}.`)

  expect(missing).toContain(
    `No user guidance hosts selected. Run atlas hosts ${flags} to inspect detection or set hosts in the manifest.`,
  )

  selectHosts(home, ['claude', 'codex'])
  expect(run(cwd, 'sync', ...scope).code).toBe(0)
  rmSync(join(home, '.claude/CLAUDE.md'))
  writeFileSync(join(home, '.codex/config.toml'), '')
  const stale = run(cwd, 'doctor', ...scope).stdout

  expect(stale).toContain('Generated guidance is missing or stale.')
  expect(stale).toContain(`Run atlas sync ${flags}.`)

  expect(stale).toContain(
    `Run atlas sync ${flags} to set project_doc_max_bytes = 65536.`,
  )
})

// A home without a profile gets the step that creates it there, and the
// pasted step creates the profile in that home, not in the default one.
test('doctor and sync repeat the home in the step that creates a personal profile', () => {
  const cwd = fixture()
  const home = join(homeFixture(), 'new home')
  mkdirSync(home)
  const scope = ['--scope', 'user', '--home', home]
  const step = `Run atlas init --scope user --home ${shellArgument(home)}.`

  expect(run(cwd, 'doctor', ...scope).stdout).toContain(step)

  const sync = run(cwd, 'sync', ...scope)
  expect(sync.stdout + sync.stderr).toContain(step)

  expect(run(cwd, 'init', '--scope', 'user', `--home=${home}`).code).toBe(0)

  expect(readFileSync(join(home, '.atlas/atlas.json'), 'utf8')).toContain(
    'schema',
  )
})

// No word on one line names a home that ends with a line break, so the step
// names the options in words.
test.skipIf(process.platform === 'win32')(
  'doctor names the options in words for a home that ends with a line break',
  () => {
    const { cwd, home, scope } = profile('home\n')
    rmSync(join(home, '.atlas/atlas.lock.json'))

    expect(run(cwd, 'doctor', ...scope).stdout).toContain(
      'Run atlas sync with the same scope and home options.',
    )
  },
)

// The option parser reads a value that starts with "-" as an option, so the
// step names such a home after --home= in one word, and the pasted step runs.
test('doctor names a home that starts with a dash after --home=', () => {
  const cwd = fixture()
  mkdirSync(join(cwd, '-profile'))
  const scope = ['--scope', 'user', '--home=-profile']
  expect(run(cwd, 'init', ...scope).code).toBe(0)
  rmSync(join(cwd, '-profile/.atlas/atlas.lock.json'))
  const doctor = run(cwd, 'doctor', ...scope).stdout

  expect(doctor).toContain('Run atlas sync --scope user --home=-profile.')

  const pasted = run(cwd, 'sync', '--scope', 'user', '--home=-profile')
  expect(pasted.stderr).toBe('')
  expect(pasted.code).toBe(0)
})

// Steps on Windows are PowerShell commands. An apostrophe doubles inside
// single quotes, and a path that PowerShell reads as one word stays bare.
test('a step on Windows quotes the home for PowerShell', () => {
  const flags = (home: string, platform: NodeJS.Platform) =>
    scopeFlags(createProject(fixture(), 'user', home), platform)

  expect(flags("C:/Users/it's", 'win32')).toBe(
    " --scope user --home 'C:/Users/it''s'",
  )

  expect(flags('C:/Users/RUNNER~1/home', 'win32')).toBe(
    ' --scope user --home C:/Users/RUNNER~1/home',
  )

  expect(flags('-profile', 'win32')).toBe(' --scope user --home=-profile')

  // PowerShell reads a leading @ as splatting and drops the word.
  expect(flags('@profile', 'win32')).toBe(" --scope user --home '@profile'")

  expect(flags("/work/it's", 'linux')).toBe(
    " --scope user --home '/work/it'\\''s'",
  )

  // PowerShell's legacy argument mode drops an empty quoted argument, so an
  // empty home follows --home= in the same word on every platform.
  expect(flags('', 'win32')).toBe(' --scope user --home=')
  expect(flags('', 'linux')).toBe(' --scope user --home=')
})

// Editing a personal managed section prints a sync command that repeats
// --home in sync, add, doctor text and doctor --json, and pasting it rebuilds
// the section in that home.
test.skipIf(process.platform === 'win32')(
  'edited personal guidance steps repeat the home and rebuild it when pasted',
  () => {
    const { cwd, home, scope } = profile('my home')
    selectHosts(home, ['claude'])
    expect(run(cwd, 'sync', ...scope).code).toBe(0)

    const claude = join(home, '.claude/CLAUDE.md')
    const written = readFileSync(claude, 'utf8')

    writeFileSync(
      claude,
      written.replace('<!-- atlas:end -->', 'Edited\n<!-- atlas:end -->'),
    )

    const expected = `atlas sync --scope user --home ${shellArgument(home)}`
    const sync = run(cwd, 'sync', ...scope)
    expect(sync.code).toBe(1)
    expect(sync.stderr).toContain(`then run ${expected}.`)
    expect(sync.stderr).toContain(`and run ${expected}.`)

    const add = run(cwd, 'add', 'core', ...scope)
    expect(add.code).toBe(1)
    expect(add.stderr).toContain(`then run ${expected}.`)

    const doctor = run(cwd, 'doctor', ...scope)
    expect(doctor.code).toBe(1)
    expect(doctor.stdout).toContain(`then run ${expected}.`)
    expect(doctor.stdout).toContain(`and run ${expected}.`)

    const json = run(cwd, 'doctor', '--json', ...scope)
    expect(json.code).toBe(1)
    expect(json.stdout).toContain(`then run ${expected}.`)

    const step = /and run (atlas sync [^\n]*)\./.exec(sync.stderr)?.[1]
    expect(step).toBe(expected)

    writeFileSync(claude, '# My notes\n')
    paste(cwd, step!)
    expect(readFileSync(claude, 'utf8')).toContain('<!-- atlas:begin')
    expect(run(cwd, 'doctor', ...scope).code).toBe(0)
  },
)

// A reserved personal guidance file with local text prints a sync command
// that repeats --home in sync and doctor, and pasting it rebuilds the file
// in that home.
test.skipIf(process.platform === 'win32')(
  'reserved personal guidance steps repeat the home and rebuild it when pasted',
  () => {
    const { cwd, home, scope } = profile('my home')
    selectHosts(home, ['cline'])
    expect(run(cwd, 'sync', ...scope).code).toBe(0)

    const cline = join(home, '.cline/rules/atlas.md')
    const original = readFileSync(cline, 'utf8')
    writeFileSync(cline, '# Local instructions\n\n' + original)

    const expected = `atlas sync --scope user --home ${shellArgument(home)}`
    const sync = run(cwd, 'sync', ...scope)
    expect(sync.code).toBe(1)

    expect(sync.stderr).toContain(
      `~/.cline/rules/atlas.md is reserved for Atlas guidance. Move local instructions to a separate rule file, then run ${expected}.`,
    )

    const doctor = run(cwd, 'doctor', ...scope)
    expect(doctor.code).toBe(1)
    expect(doctor.stdout).toContain(`then run ${expected}.`)

    const step = /then run (atlas sync [^\n]*)\./.exec(sync.stderr)?.[1]
    expect(step).toBe(expected)

    writeFileSync(cline, '')
    paste(cwd, step!)
    expect(readFileSync(cline, 'utf8')).toContain('<!-- atlas:begin')
    expect(run(cwd, 'doctor', ...scope).code).toBe(0)
  },
)

// When no one-line word can name the home, guidance errors name the options
// in words instead of printing a bare command.
test.skipIf(process.platform === 'win32')(
  'guidance errors name the options in words for a home ending in a line break',
  () => {
    const { cwd, home, scope } = profile('home\n')
    selectHosts(home, ['claude', 'cline'])
    expect(run(cwd, 'sync', ...scope).code).toBe(0)

    const claude = join(home, '.claude/CLAUDE.md')

    writeFileSync(
      claude,
      readFileSync(claude, 'utf8').replace(
        '<!-- atlas:end -->',
        'Edited\n<!-- atlas:end -->',
      ),
    )

    const edited = run(cwd, 'sync', ...scope)
    expect(edited.code).toBe(1)

    expect(edited.stderr).toContain(
      'then run atlas sync with the same scope and home options.',
    )

    expect(run(cwd, 'doctor', ...scope).stdout).toContain(
      'then run atlas sync with the same scope and home options.',
    )

    writeFileSync(claude, '# Clean\n')
    expect(run(cwd, 'sync', ...scope).code).toBe(0)

    const cline = join(home, '.cline/rules/atlas.md')
    writeFileSync(cline, '# Local\n\n' + readFileSync(cline, 'utf8'))

    const reserved = run(cwd, 'sync', ...scope)
    expect(reserved.code).toBe(1)

    expect(reserved.stderr).toContain(
      'then run atlas sync with the same scope and home options.',
    )
  },
)

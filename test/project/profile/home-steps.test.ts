import { join } from 'node:path'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { createProject, scopeFlags } from '../../../src/project/index.ts'
import {
  homesSupport,
  shellArgument,
  skillsSupport,
} from '../../support/index.ts'

const { test } = homesSupport
const { fixture, homeFixture, run } = skillsSupport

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

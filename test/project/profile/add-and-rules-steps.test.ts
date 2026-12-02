import { join } from 'node:path'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { guidanceDigest } from '../../../src/lock/index.ts'
import {
  childEnvironment,
  homesSupport,
  shellArgument,
  skillsSupport,
} from '../../support/index.ts'

const { test } = homesSupport
const { cli, fixture, homeFixture, run } = skillsSupport

const repeatedPack = '# Review\n\n## Examples\n\nOne.\n\n## Examples\n\nTwo.\n'

function profile(name = 'my home') {
  const cwd = fixture()
  const home = join(homeFixture(), name)
  mkdirSync(home)
  const scope = ['--scope', 'user', '--home', home]
  expect(run(cwd, 'init', ...scope).code).toBe(0)

  return { cwd, home, scope }
}

test('doctor and sync give the same scoped step for an unknown pack source', () => {
  const { cwd, home, scope } = profile()
  const manifest = join(home, '.atlas/atlas.json')
  const profileState = JSON.parse(readFileSync(manifest, 'utf8'))

  writeFileSync(
    manifest,
    JSON.stringify({
      ...profileState,
      packs: {
        'team/review': {
          version: '1.0.0',
          sha256: guidanceDigest(repeatedPack),
        },
      },
    }),
  )

  const flags = `--scope user --home ${shellArgument(home)}`
  const step = `Run atlas source add team <path-or-repo> ${flags} to register it.`
  const doctor = run(cwd, 'doctor', ...scope)
  const sync = run(cwd, 'sync', ...scope)

  expect(doctor.code).toBe(1)
  expect(sync.code).toBe(1)
  expect(doctor.stdout).toContain('Unknown pack source "team".')
  expect(doctor.stdout).toContain(step)
  expect(sync.stderr).toContain(step)
})

// Runs a printed step with a decoy HOME so pasting it proves the step acted
// on the --home profile and left HOME untouched.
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

// Duplicate-pack and already-selected-pack errors in atlas add repeat the
// scope options, including --home and --path, and pasting acts on that target.
test.skipIf(process.platform === 'win32')(
  'atlas add errors repeat scope options and act on the target when pasted',
  () => {
    const { cwd, home, scope } = profile()
    const expected = `atlas add --scope user --home ${shellArgument(home)}`

    const dup = run(cwd, 'add', 'core', 'core', ...scope)
    expect(dup.code).toBe(1)

    const dupStep = /Run (atlas add [^\n]*?) and list each pack once\./.exec(
      dup.stderr,
    )?.[1]

    expect(dupStep).toBe(expected)
    paste(cwd, `${dupStep} core`)

    const already = run(cwd, 'add', 'core', 'react', ...scope)
    expect(already.code).toBe(1)

    const alreadyStep =
      /Run (atlas add [^\n]*?) again with only new packs\./.exec(
        already.stderr,
      )?.[1]

    expect(alreadyStep).toBe(expected)
    paste(cwd, `${alreadyStep} react`)

    const manifest = JSON.parse(
      readFileSync(join(home, '.atlas/atlas.json'), 'utf8'),
    )

    expect(Object.keys(manifest.packs).sort()).toEqual(['core', 'react'])

    // A dash-prefixed project scope repeats --path=<folder>.
    mkdirSync(join(cwd, '-web'))
    expect(run(cwd, 'init').code).toBe(0)
    expect(run(cwd, 'add', 'core', '--path=-web').code).toBe(0)

    const scopedDup = run(cwd, 'add', 'react', 'react', '--path=-web')
    expect(scopedDup.code).toBe(1)

    expect(scopedDup.stderr).toContain(
      'Run atlas add --path=-web and list each pack once.',
    )

    const scopedAlready = run(cwd, 'add', 'core', 'react', '--path=-web')
    expect(scopedAlready.code).toBe(1)

    const scopedStep =
      /Run (atlas add [^\n]*?) again with only new packs\./.exec(
        scopedAlready.stderr,
      )?.[1]

    expect(scopedStep).toBe('atlas add --path=-web')
    paste(cwd, `${scopedStep} react`)

    const projectManifest = JSON.parse(
      readFileSync(join(cwd, 'atlas.json'), 'utf8'),
    )

    expect(Object.keys(projectManifest.scopes['-web'].packs).sort()).toEqual([
      'core',
      'react',
    ])
  },
)

// Ambiguous disabled-entry steps in rules disable, sync and doctor repeat the
// scope options, including --home and --path, and pasting clears and disables
// the occurrence in that target.
test.skipIf(process.platform === 'win32')(
  'ambiguous rules steps repeat scope options and act on the target when pasted',
  () => {
    const { cwd, home, scope } = profile()
    const packDir = join(home, 'team/review')
    mkdirSync(packDir, { recursive: true })
    writeFileSync(join(packDir, '1.0.0.md'), repeatedPack)

    writeFileSync(
      join(home, '.atlas/atlas.json'),
      JSON.stringify({
        schema: 2,
        sources: { team: './team' },
        packs: {
          'team/review': {
            version: '1.0.0',
            sha256: guidanceDigest(repeatedPack),
          },
        },
        disabled: { 'team/review': ['Examples'] },
      }),
    )

    const flags = `--scope user --home ${shellArgument(home)}`
    const sync = run(cwd, 'sync', ...scope)
    expect(sync.code).toBe(0)

    const disableStep =
      /clear the entry and run (atlas rules disable [^\n]*?) with --occurrence\./.exec(
        sync.stderr,
      )?.[1]

    expect(disableStep).toBe(`atlas rules disable ${flags}`)

    expect(run(cwd, 'doctor', ...scope).stdout).toContain(
      `clear the entry and run ${disableStep} with --occurrence.`,
    )

    const blocked = run(
      cwd,
      'rules',
      'disable',
      'team/review',
      'Examples',
      '--occurrence',
      '1',
      ...scope,
    )

    expect(blocked.code).toBe(1)

    const enableStep =
      /Clear it with (atlas rules enable [^\n]*?) without --occurrence/.exec(
        blocked.stderr,
      )?.[1]

    expect(enableStep).toBe(`atlas rules enable ${flags}`)

    paste(cwd, `${enableStep} team/review Examples`)
    paste(cwd, `${disableStep} team/review Examples --occurrence 1`)

    const manifest = JSON.parse(
      readFileSync(join(home, '.atlas/atlas.json'), 'utf8'),
    )

    expect(manifest.disabled['team/review']).toEqual([
      { heading: 'Examples', occurrence: 1 },
    ])
  },
)

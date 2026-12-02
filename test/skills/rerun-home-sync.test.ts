import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  childEnvironment,
  homesSupport,
  shellArgument,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport

const { cli, fixture, homeFixture, localSkill, run, interrupt, instructions } =
  skillsSupport

function spacedHome(name = 'my home') {
  const home = join(homeFixture(), name)
  mkdirSync(home)

  return home
}

function printed(output: string, pattern: RegExp) {
  const command = pattern.exec(output)?.[1]
  expect(command).toBeDefined()

  return command!
}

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

// Sync warns and skill add refuses an edited ownership file with a sync step
// that repeats --home, and pasting that step reinstalls the copy in that home.
test.skipIf(process.platform === 'win32')(
  'sync and skill add repeat the home in edited ownership file steps',
  () => {
    const cwd = fixture()
    const home = spacedHome()
    const scope = ['--scope', 'user', '--home', home]
    const source = localSkill(cwd)
    expect(run(cwd, 'init', ...scope).code).toBe(0)

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'claude', ...scope)
        .code,
    ).toBe(0)

    const copy = join(home, '.claude/skills/review-check')
    const markerFile = join(copy, '.atlas-skill.json')
    const written = readFileSync(markerFile, 'utf8')

    writeFileSync(
      markerFile,
      JSON.stringify(JSON.parse(written), null, 2) + '\n',
    )

    const sync = run(cwd, 'sync', ...scope)
    expect(sync.code).toBe(0)

    const syncStep = printed(
      sync.stderr,
      /delete the copy and run (atlas sync [^\n]*?) to install it again\./,
    )

    expect(syncStep).toBe(
      `atlas sync --scope user --home ${shellArgument(home)}`,
    )

    writeFileSync(join(source, 'SKILL.md'), instructions + '\nVersion two.\n')

    const update = run(
      cwd,
      'skill',
      'add',
      './review-check',
      '--host',
      'claude',
      ...scope,
    )

    expect(update.code).toBe(1)

    const addStep = printed(
      update.stderr,
      /delete the copy and run (atlas sync [^\n]*?) to install it again\./,
    )

    expect(addStep).toBe(syncStep)

    // Restore source so the pasted sync command reinstalls the locked version.
    writeFileSync(join(source, 'SKILL.md'), instructions)
    rmSync(copy, { recursive: true })
    paste(cwd, syncStep)
    expect(existsSync(join(copy, 'SKILL.md'))).toBe(true)
  },
)

// Offline sync for an uncached GitHub skill repeats --home in its rerun step.
test('offline sync repeats the home when a GitHub skill is not cached', () => {
  const cwd = fixture()
  const home = spacedHome()
  const scope = ['--scope', 'user', '--home', home]
  localSkill(cwd)
  expect(run(cwd, 'init', ...scope).code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'claude', ...scope)
      .code,
  ).toBe(0)

  const lockPath = join(home, '.atlas/atlas.skills.lock.json')
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
  lock.skills['review-check'].source = 'github:example/skills#review-check'
  writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n')
  rmSync(join(home, '.atlas/skill-cache'), { recursive: true, force: true })

  const offline = run(cwd, 'sync', '--offline', ...scope)
  expect(offline.code).toBe(1)

  expect(offline.stderr).toContain(
    `No verified cached copy of skill "review-check". Run atlas sync --scope user --home ${shellArgument(home)} online first.`,
  )
})

// When an uncached local skill differs from its lock, sync prints a skill add
// step with --home and names the source and hosts to supply.
test.skipIf(process.platform === 'win32')(
  'sync repeats the home when a locked skill differs from its lock',
  () => {
    const cwd = fixture()
    const home = spacedHome()
    const scope = ['--scope', 'user', '--home', home]
    const source = localSkill(cwd)
    expect(run(cwd, 'init', ...scope).code).toBe(0)

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'claude', ...scope)
        .code,
    ).toBe(0)

    rmSync(join(home, '.atlas/skill-cache'), { recursive: true, force: true })
    writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

    const sync = run(cwd, 'sync', ...scope)
    expect(sync.code).toBe(1)

    const step = printed(
      sync.stderr,
      /Restore the pinned source or rerun (atlas skill add [^\n]*?) with the skill's source and hosts to select a new version\./,
    )

    expect(step).toBe(
      `atlas skill add --scope user --home ${shellArgument(home)}`,
    )

    paste(cwd, `${step} ./review-check --host claude`)
    expect(run(cwd, 'sync', ...scope).code).toBe(0)

    expect(
      readFileSync(join(home, '.claude/skills/review-check/SKILL.md'), 'utf8'),
    ).toContain('Updated.')
  },
)

// When a personal skill loses its lock entry, sync and doctor print a skill
// add step with --home, and pasting it with the source restores that home.
test.skipIf(process.platform === 'win32')(
  'sync and doctor repeat the home when a skill lock entry is missing',
  () => {
    const cwd = fixture()
    const home = spacedHome()
    const scope = ['--scope', 'user', '--home', home]
    localSkill(cwd)
    expect(run(cwd, 'init', ...scope).code).toBe(0)

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'claude', ...scope)
        .code,
    ).toBe(0)

    rmSync(join(home, '.atlas/atlas.skills.lock.json'))

    const sync = run(cwd, 'sync', ...scope)
    expect(sync.code).toBe(1)

    const step = printed(
      sync.stderr,
      /Missing or stale lock for skill "review-check"\. Rerun (atlas skill add [^\n]*?) with its pinned source and hosts\./,
    )

    expect(step).toBe(
      `atlas skill add --scope user --home ${shellArgument(home)}`,
    )

    expect(run(cwd, 'doctor', ...scope).stdout).toContain(
      `Rerun ${step} with its pinned source and hosts.`,
    )

    paste(cwd, `${step} ./review-check --host claude`)
    expect(existsSync(join(home, '.atlas/atlas.skills.lock.json'))).toBe(true)

    const selections = JSON.parse(
      readFileSync(join(home, '.atlas/atlas.skills.json'), 'utf8'),
    )

    expect(selections.skills['review-check'].hosts).toEqual(['claude'])
    expect(existsSync(join(home, '.agents/skills/review-check'))).toBe(false)
    expect(run(cwd, 'sync', ...scope).code).toBe(0)
  },
)

// After an interrupted adoption, sync prints a skill add step with --home and
// names the source and hosts to supply, and pasting it saves the selection.
test.skipIf(process.platform === 'win32')(
  'sync repeats the home in its message after an interrupted adoption',
  () => {
    const cwd = fixture()
    const home = spacedHome()
    const scope = ['--scope', 'user', '--home', home]
    localSkill(cwd)
    expect(run(cwd, 'init', ...scope).code).toBe(0)

    const adopted = join(home, '.claude/skills/review-check')
    mkdirSync(adopted, { recursive: true })
    writeFileSync(join(adopted, 'SKILL.md'), instructions)

    interrupt(
      cwd,
      `installSkillLines(process.cwd(), "./review-check", { scope: "user", home: ${JSON.stringify(home)}, hosts: ["claude"] }, undefined, { afterAdopt: () => process.exit(75) })`,
      home,
    )

    const preview = run(cwd, 'sync', '--dry-run', ...scope)
    expect(preview.code).toBe(0)

    const previewStep = printed(
      preview.stdout,
      /Rerun (atlas skill add [^\n]*?) with the same source and hosts if the selection was not saved\./,
    )

    expect(previewStep).toBe(
      `atlas skill add --scope user --home ${shellArgument(home)}`,
    )

    const sync = run(cwd, 'sync', ...scope)
    expect(sync.code).toBe(0)

    const step = printed(
      sync.stdout,
      /Rerun (atlas skill add [^\n]*?) with the same source and hosts if the selection was not saved\./,
    )

    expect(step).toBe(previewStep)
    paste(cwd, `${step} ./review-check --host claude`)

    const selections = JSON.parse(
      readFileSync(join(home, '.atlas/atlas.skills.json'), 'utf8'),
    )

    expect(Object.keys(selections.skills)).toEqual(['review-check'])
  },
)

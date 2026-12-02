import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  childEnvironment,
  homesSupport,
  keptRemovalSupport,
  shellArgument,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport

const { cli, fixture, homeFixture, localSkill, run, interrupt, instructions } =
  skillsSupport

// A home whose path a printed step must quote.
function spacedHome() {
  const home = join(homeFixture(), 'my home')
  mkdirSync(home)

  return home
}

// The printed command that the pattern captures. A step names the home
// that --home named, and pasting it without that home would act on the
// default home.
function printed(output: string, pattern: RegExp) {
  const command = pattern.exec(output)?.[1]
  expect(command).toBeDefined()

  return command!
}

// Runs a printed Atlas command in a POSIX shell, as a user pastes it, with
// atlas defined as this checkout's CLI.
function paste(cwd: string, command: string) {
  const atlas = `atlas() { ${JSON.stringify(process.execPath)} ${JSON.stringify(cli)} "$@"; }`

  const result = Bun.spawnSync(['/bin/sh', '-c', `${atlas}; ${command}`], {
    cwd,
    env: childEnvironment({ PATH: '', CODEX_HOME: '', COPILOT_HOME: '' }),
  })

  expect(result.exitCode).toBe(0)
}

// A personal Claude update through a ~/.claude/skills link stopped after it
// staged a file, and the user then pointed the link at another folder.
// Sync stops, and its step, pasted once the link is back, recovers the
// journal of that home.
test.skipIf(process.platform === 'win32')(
  'the step that a personal recovery stop prints reruns sync for its home',
  () => {
    const cwd = fixture()
    const home = spacedHome()
    const scope = ['--scope', 'user', '--home', home]
    const source = localSkill(cwd)
    const claude = join(home, '.claude/skills')
    const agents = join(home, '.agents/skills')
    expect(run(cwd, 'init', ...scope).code).toBe(0)
    mkdirSync(agents, { recursive: true })
    mkdirSync(join(home, '.claude'))
    symlinkSync(agents, claude, 'dir')

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'claude', ...scope)
        .code,
    ).toBe(0)

    writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

    interrupt(
      cwd,
      `installSkillLines(process.cwd(), "./review-check", { scope: "user", home: ${JSON.stringify(home)}, hosts: ["claude"] }, undefined, { afterStagedFile: () => process.exit(75) })`,
      home,
    )

    mkdirSync(join(home, 'other'))
    renameSync(claude, join(home, 'link-aside'))
    symlinkSync(join(home, 'other'), claude, 'dir')
    const sync = run(cwd, 'sync', ...scope)
    expect(sync.code).toBe(1)
    const step = printed(sync.stderr, /Then run (atlas sync [^\n]*)\.\n/)
    expect(step).toBe(`atlas sync --scope user --home ${shellArgument(home)}`)
    // Doctor makes sync's checks on the record, so it prints the same step.
    expect(run(cwd, 'doctor', ...scope).stdout).toContain(`Then run ${step}.`)

    renameSync(claude, join(home, 'other-link'))
    symlinkSync(agents, claude, 'dir')
    paste(cwd, step)
    expect(readdirSync(join(home, '.atlas/skill-transactions'))).toEqual([])
  },
)

// A personal Claude removal moved a copy that is the skill's source folder
// into staging, so recovery puts it back, and the user then replaced the
// ~/.claude/skills link with a plain folder. Sync and doctor stop on the
// removal's route, and the step, pasted once the link is back, puts the
// copy back in that home.
test.skipIf(process.platform === 'win32')(
  'the step that a removal route stop prints reruns sync for its home',
  () => {
    const home = spacedHome()
    const { cwd, scope, agents, claude } = keptRemovalSupport.personalCopy(home)
    rmSync(claude)
    mkdirSync(claude)

    const sync = run(cwd, 'sync', ...scope)
    expect(sync.code).toBe(1)
    expect(sync.stderr).toContain('of an interrupted removal')
    const step = printed(sync.stderr, /Then run (atlas sync [^\n]*)\.\n/)
    expect(step).toBe(`atlas sync --scope user --home ${shellArgument(home)}`)

    const doctor = run(cwd, 'doctor', ...scope).stdout
    expect(doctor).toContain('Recorded skill removal stops atlas sync.')
    expect(doctor).toContain(`Then run ${step}.`)

    rmSync(claude, { recursive: true })
    symlinkSync(agents, claude, 'dir')
    paste(cwd, step)
    expect(existsSync(join(agents, 'review-check/SKILL.md'))).toBe(true)
  },
)

// A personal removal stopped between its selection and lock writes, so the
// lock keeps an entry without a selection. Doctor's step clears it in that
// home.
test.skipIf(process.platform === 'win32')(
  "doctor's step for a lock entry without a selection clears it in its home",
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

    interrupt(
      cwd,
      `removeSkill(process.cwd(), "review-check", { scope: "user", home: ${JSON.stringify(home)} }, { afterSelections: () => process.exit(75) })`,
      home,
    )

    expect(run(cwd, 'sync', ...scope).code).toBe(0)
    const doctor = run(cwd, 'doctor', ...scope).stdout

    const step = printed(
      doctor,
      /lock entry but no selection\. Run (atlas skill remove [^\n]*) to clear it\./,
    )

    expect(step).toBe(
      `atlas skill remove review-check --scope user --home ${shellArgument(home)}`,
    )

    paste(cwd, step)

    expect(run(cwd, 'doctor', ...scope).stdout).not.toContain(
      'lock entry but no selection',
    )
  },
)

// No host is detected for the profile, so skill add names the command that
// lists hosts for that home.
test('skill add names the home in its step when no user host is detected', () => {
  const cwd = fixture()
  const home = spacedHome()
  const scope = ['--scope', 'user', '--home', home]
  localSkill(cwd)
  expect(run(cwd, 'init', ...scope).code).toBe(0)
  const add = run(cwd, 'skill', 'add', './review-check', ...scope)
  expect(add.code).toBe(1)

  expect(add.stderr).toContain(
    `No user hosts detected. Run atlas hosts --scope user --home ${shellArgument(home)} or select a host with --host.`,
  )
})

// A personal Claude install stopped after it staged a file. Doctor's step
// for the staging folder, pasted as printed, recovers the journal of that
// home.
test.skipIf(process.platform === 'win32')(
  "doctor's step for a recorded staging folder recovers it in its home",
  () => {
    const cwd = fixture()
    const home = spacedHome()
    const scope = ['--scope', 'user', '--home', home]
    localSkill(cwd)
    expect(run(cwd, 'init', ...scope).code).toBe(0)

    interrupt(
      cwd,
      `installSkillLines(process.cwd(), "./review-check", { scope: "user", home: ${JSON.stringify(home)}, hosts: ["claude"] }, undefined, { afterStagedFile: () => process.exit(75) })`,
      home,
    )

    const step = printed(
      run(cwd, 'doctor', ...scope).stdout,
      /belongs to a recorded transaction\. Run (atlas sync [^\n]*) to recover it\./,
    )

    expect(step).toBe(`atlas sync --scope user --home ${shellArgument(home)}`)
    paste(cwd, step)
    expect(readdirSync(join(home, '.atlas/skill-transactions'))).toEqual([])
  },
)

// The user moved a personal copy aside. Doctor's step, pasted as printed,
// installs it again in that home.
test.skipIf(process.platform === 'win32')(
  "doctor's step for a missing copy installs it in its home",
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

    const copy = join(home, '.claude/skills/review-check')
    renameSync(copy, join(home, 'copy-aside'))

    const step = printed(
      run(cwd, 'doctor', ...scope).stdout,
      /is missing from its recorded install path\. Run (atlas sync [^\n]*?)\. atlas sync changes no skill/,
    )

    expect(step).toBe(`atlas sync --scope user --home ${shellArgument(home)}`)
    paste(cwd, step)
    expect(existsSync(join(copy, 'SKILL.md'))).toBe(true)
  },
)

// The user edited a personal copy's ownership file. Doctor's step, pasted
// as printed after the copy is deleted, installs it again in that home.
test.skipIf(process.platform === 'win32')(
  "doctor's step for an edited ownership file installs the copy in its home",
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

    const copy = join(home, '.claude/skills/review-check')
    writeFileSync(join(copy, '.atlas-skill.json'), '{"edited":true}\n')

    const step = printed(
      run(cwd, 'doctor', ...scope).stdout,
      /delete the copy and run (atlas sync [^\n]*?) to install it again\./,
    )

    expect(step).toBe(`atlas sync --scope user --home ${shellArgument(home)}`)
    rmSync(copy, { recursive: true })
    paste(cwd, step)
    expect(existsSync(join(copy, 'SKILL.md'))).toBe(true)
  },
)

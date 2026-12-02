import { join } from 'node:path'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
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

// skill remove stops on an interrupted install with a sync step that repeats
// --home, and pasting that step finishes the install in that home.
test.skipIf(process.platform === 'win32')(
  'skill remove repeats the home after an interrupted install',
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
      `installSkillLines(process.cwd(), "./review-check", { scope: "user", home: ${JSON.stringify(home)}, hosts: ["codex"] }, undefined, { rename: (from, to) => { require("node:fs").renameSync(from, to); process.exit(75) } })`,
      home,
    )

    const remove = run(cwd, 'skill', 'remove', 'review-check', ...scope)
    expect(remove.code).toBe(1)

    const step = printed(
      remove.stderr,
      /has an interrupted install\. Run (atlas sync [^\n]*?), then rerun the command\./,
    )

    expect(step).toBe(`atlas sync --scope user --home ${shellArgument(home)}`)
    paste(cwd, step)
    expect(readdirSync(join(home, '.atlas/skill-transactions'))).toEqual([])
    expect(run(cwd, 'skill', 'remove', 'review-check', ...scope).code).toBe(0)
  },
)

// skill remove stops on an interrupted adoption with a skill add step that
// repeats --home, and pasting it finishes the adoption in that home.
test.skipIf(process.platform === 'win32')(
  'skill remove repeats the home after an interrupted adoption',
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

    const remove = run(cwd, 'skill', 'remove', 'review-check', ...scope)
    expect(remove.code).toBe(1)

    const step = printed(
      remove.stderr,
      /Rerun (atlas skill add [^\n]*?) with the same source and hosts to finish it/,
    )

    expect(step).toBe(
      `atlas skill add --scope user --home ${shellArgument(home)}`,
    )

    paste(cwd, `${step} ./review-check --host claude`)
    expect(run(cwd, 'skill', 'remove', 'review-check', ...scope).code).toBe(0)
  },
)

// skill remove --host with a missing lock entry prints a skill remove step
// that repeats --home, and pasting it clears the selection in that home.
test.skipIf(process.platform === 'win32')(
  'skill remove --host repeats the home when the lock entry is missing',
  () => {
    const cwd = fixture()
    const home = spacedHome()
    const scope = ['--scope', 'user', '--home', home]
    localSkill(cwd)
    expect(run(cwd, 'init', ...scope).code).toBe(0)

    expect(
      run(
        cwd,
        'skill',
        'add',
        './review-check',
        '--host',
        'claude',
        '--host',
        'codex',
        ...scope,
      ).code,
    ).toBe(0)

    const lockPath = join(home, '.atlas/atlas.skills.lock.json')
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
    delete lock.skills['review-check']
    writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n')

    const remove = run(
      cwd,
      'skill',
      'remove',
      'review-check',
      '--host',
      'claude',
      ...scope,
    )

    expect(remove.code).toBe(1)

    const step = printed(
      remove.stderr,
      /missing or stale lock entry\. Run (atlas skill remove [^\n]*?) without --host/,
    )

    expect(step).toBe(
      `atlas skill remove review-check --scope user --home ${shellArgument(home)}`,
    )

    paste(cwd, step)

    const selections = JSON.parse(
      readFileSync(join(home, '.atlas/atlas.skills.json'), 'utf8'),
    )

    expect(selections.skills).toEqual({})
  },
)

import { dirname, join } from 'node:path'
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import {
  childEnvironment,
  folderDeleteCommand,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'
import { commandStderr } from '../support/command-stderr.ts'

const { test } = homesSupport
const { fixture, localSkill, interruptRemoval, cli } = skillsSupport

const git = Bun.which('git')

// Runs Atlas with git on PATH, so its delete advice asks git whether it
// tracks the kept folder.
function run(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync([process.execPath, cli, ...args], {
    cwd,
    env: childEnvironment({
      PATH: dirname(git!),
      CODEX_HOME: '',
      COPILOT_HOME: '',
    }),
  })

  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: commandStderr(result.stderr.toString(), args),
  }
}

// A project that commits a skill copy with a nested folder, then stops a
// removal of that copy after it saved the skill state and before it moved
// the copy.
function committedRemoval() {
  const cwd = fixture()
  const source = localSkill(cwd)
  mkdirSync(join(source, 'nested'))
  writeFileSync(join(source, 'nested/notes.md'), 'Notes.\n')

  const commit = (...args: string[]) =>
    expect(
      Bun.spawnSync([git!, ...args], { env: childEnvironment({}), cwd })
        .exitCode,
    ).toBe(0)

  commit('init', '--quiet')
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  commit('add', '.')

  commit(
    '-c',
    'user.name=Atlas Test',
    '-c',
    'user.email=atlas@example.invalid',
    'commit',
    '--quiet',
    '--no-gpg-sign',
    '-m',
    'Add skill',
  )

  interruptRemoval(cwd, 'afterWrite')
  const copy = join(cwd, '.agents/skills/review-check')

  return { cwd, copy, nested: join(copy, 'nested') }
}

// The folder no longer matches what Git tracks, so the advice is rm, and
// the search for a nested repository never reads the changed folder.
const kept = (copy: string) =>
  `Kept skill copy at ${shownPath(copy)} from an interrupted removal because it changed after the removal was interrupted.\nTo delete it, run:\n  ${folderDeleteCommand(copy)}`

test.skipIf(!git)(
  'sync keeps a tracked copy whose tracked folder became a file after an interrupted removal',
  () => {
    const { cwd, copy, nested } = committedRemoval()
    rmSync(nested, { recursive: true })
    writeFileSync(nested, 'A file now.\n')

    const sync = run(cwd, 'sync')
    expect(sync.code).toBe(0)
    expect(sync.stderr).toContain(kept(copy))
    expect(run(cwd, 'sync').code).toBe(0)
    expect(run(cwd, 'doctor').stderr).toBe('')
  },
)

test.skipIf(!git || process.platform === 'win32' || process.getuid?.() === 0)(
  'sync keeps a tracked copy with an unreadable tracked folder after an interrupted removal',
  () => {
    const { cwd, copy, nested } = committedRemoval()
    chmodSync(nested, 0o000)

    try {
      const sync = run(cwd, 'sync')
      expect(sync.code).toBe(0)
      expect(sync.stderr).toContain(kept(copy))
      expect(run(cwd, 'sync').code).toBe(0)
    } finally {
      chmodSync(nested, 0o700)
    }
  },
)

import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  folderDeleteCommand,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport

const {
  fixture,
  localSkill,
  run,
  interrupt,
  interruptRemoval,
  selectProjectHosts,
} = skillsSupport

const linked =
  'Its path leads through a link, so Atlas gives no command that deletes it.'

function stagingIn(base: string) {
  const [stage] = readdirSync(base).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )

  expect(stage).toBeDefined()

  return join(base, stage!)
}

// A removal stopped before it recorded its staging folder, and the folder
// then gained a file. Sync drops such a journal and leaves the folder with
// no delete command, so doctor says that instead of saying sync recovers it.
test('doctor says sync drops a removal journal without a staging identity', () => {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  interruptRemoval(cwd, 'afterStaging')
  const staging = stagingIn(join(cwd, '.agents/skills'))
  writeFileSync(join(staging, 'notes.md'), 'My notes.\n')

  const doctor = run(cwd, 'doctor').stdout

  expect(doctor).toContain(
    `Skill staging directory belongs to a recorded removal that stopped before it recorded this folder's identity. atlas sync drops this record and leaves this folder. atlas sync changes no skill while a selected skill fails to load or to plan its install.\nAtlas prints no delete command for it.`,
  )

  expect(doctor).toContain(
    "Recorded skill removal stopped before it recorded its staging folder's identity. atlas sync drops this record and leaves the skill copy as it is.",
  )

  expect(doctor).not.toContain('to recover it')

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(0)

  expect(sync.stderr).toContain(
    'Discarded the record of an interrupted removal that had not started',
  )

  expect(doctor).not.toContain(folderDeleteCommand(staging))
  expect(sync.stderr).not.toContain(folderDeleteCommand(staging))
  expect(readFileSync(join(staging, 'notes.md'), 'utf8')).toBe('My notes.\n')
})

test('doctor says sync removes the empty staging folder of a journal without a staging identity', () => {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  interruptRemoval(cwd, 'afterStaging')
  const staging = stagingIn(join(cwd, '.agents/skills'))

  const doctor = run(cwd, 'doctor')

  expect(doctor.stdout).toContain(
    "Skill staging directory belongs to a recorded removal that stopped before it recorded this folder's identity. atlas sync drops this record and removes this empty folder.",
  )

  expect(doctor.stdout).not.toContain(
    'Cleanup of the empty staging folder is unfinished.',
  )

  expect(run(cwd, 'sync').code).toBe(0)
  expect(existsSync(staging)).toBe(false)
})

// A Claude removal stopped, and the user replaced the Claude skill folder
// with a link to the Codex one, which now holds a folder
// of the user's with the staging folder's name. A project never scans a
// linked host folder, so doctor finds that folder only through the Codex
// path. It resolves the path the journal recorded as well, and gives sync's
// advice for a folder that a link leads to, which has no delete command.
test.each([
  [
    'without a staging identity',
    'afterStaging',
    "that stopped before it recorded this folder's identity",
  ],
  [
    'from a copied project',
    'afterRemove',
    'that this machine did not start, as in a copied project or profile',
  ],
])(
  'doctor resolves the staging path of a removal journal %s under an unscanned linked host folder',
  (_, hook, reason) => {
    const cwd = fixture()
    localSkill(cwd)
    expect(run(cwd, 'init').code).toBe(0)

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'claude').code,
    ).toBe(0)

    interruptRemoval(cwd, hook)

    // A removal that had not started leaves the Claude selection, so the
    // user selects Codex instead and sync no longer writes Claude's folder.
    if (hook === 'afterStaging') selectProjectHosts(cwd, ['codex'])

    const claude = join(cwd, '.claude/skills')
    const stage = stagingIn(claude).slice(claude.length + 1)
    const agents = join(cwd, '.agents/skills')
    const theirs = join(agents, stage)
    mkdirSync(theirs, { recursive: true })
    writeFileSync(join(theirs, 'notes.md'), 'My notes.\n')
    renameSync(claude, join(cwd, 'claude-before'))
    symlinkSync(agents, claude, 'dir')

    const doctor = run(cwd, 'doctor').stdout

    expect(doctor).toContain(
      `Skill staging directory belongs to a recorded removal ${reason}. atlas sync drops this record and leaves this folder. atlas sync changes no skill while a selected skill fails to load or to plan its install.\n${linked}`,
    )

    expect(doctor).not.toContain('left from an interrupted run')
    expect(doctor).not.toContain('rm -r')
    expect(doctor).not.toContain('Remove-Item')

    const sync = run(cwd, 'sync')
    expect(sync.code).toBe(0)
    expect(sync.stderr).toContain(linked)
    expect(sync.stdout + sync.stderr).not.toContain('rm -r')
    expect(sync.stdout + sync.stderr).not.toContain('Remove-Item')
    expect(readFileSync(join(theirs, 'notes.md'), 'utf8')).toBe('My notes.\n')
  },
)

// An install for Claude stopped after it recorded its staging folder, and
// the user moved the Claude skill folder to the Codex path and linked it
// back. Doctor reaches the staging folder only through the Codex path. It
// resolves the path the journal recorded and gives the message that stops
// sync, which recovers the install only through the recorded path, instead
// of a delete command for Atlas's own staging folder.
test('doctor gives the stop message for an install journal under an unscanned linked host folder', () => {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  interrupt(
    cwd,
    'installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["claude"] }, undefined, { afterStagedFile: () => process.exit(75) })',
  )

  const claude = join(cwd, '.claude/skills')
  const agents = join(cwd, '.agents/skills')
  mkdirSync(join(cwd, '.agents'), { recursive: true })
  renameSync(claude, agents)
  symlinkSync(agents, claude, 'dir')

  const stop = `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted install leads through the link ${shownPath(claude)}.`

  const doctor = run(cwd, 'doctor').stdout
  expect(doctor).toContain(`Recorded skill install stops atlas sync. ${stop}`)

  expect(doctor).toContain(
    `Skill staging directory belongs to a recorded install that atlas sync cannot recover yet. ${stop}`,
  )

  expect(doctor).not.toContain('rm -r')
  expect(doctor).not.toContain('Remove-Item')

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain(stop)
  expect(stagingIn(agents)).toBeDefined()
})

import { join } from 'node:path'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  folderDeleteCommand,
  folderMoveCommand,
  homesSupport,
  linkDeleteCommand,
  shellArgument,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport

const {
  fixture,
  homeFixture,
  localSkill,
  run,
  interrupt,
  interruptRemoval,
  instructions,
} = skillsSupport

// A removal that stopped before it recorded its staging folder leaves a
// journal without a staging identity, and the copy where it was. Sync drops
// that journal and gives advice for whatever sits at the staging path. A
// journal that never moved the copy gets no restore advice, so sync never
// fails on a file there and never names a folder that a link leads to.
function interruptedRemoval() {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  interruptRemoval(cwd, 'afterStaging')
  const base = join(cwd, '.agents/skills')

  const [stage] = readdirSync(base).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )

  expect(stage).toBeDefined()

  return { cwd, staging: join(base, stage!) }
}

test('sync gives delete advice for a file at the staging path of a dropped journal', () => {
  const { cwd, staging } = interruptedRemoval()
  rmSync(staging, { recursive: true })
  writeFileSync(staging, 'A file now.\n')

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(0)

  expect(sync.stderr).toContain(
    `Left the folder ${shownPath(staging)} because Atlas cannot show that it created it.\nTo delete it, run:\n  ${folderDeleteCommand(staging)}`,
  )

  expect(sync.stderr).not.toContain('previous')
  expect(existsSync(staging)).toBe(true)
  expect(run(cwd, 'sync').code).toBe(0)
})

test('sync names no folder that a link at the staging path leads to', () => {
  const { cwd, staging } = interruptedRemoval()
  const mine = join(cwd, 'mine')
  mkdirSync(join(mine, 'previous'), { recursive: true })
  writeFileSync(join(mine, 'previous/SKILL.md'), instructions)
  rmSync(staging, { recursive: true })
  symlinkSync(mine, staging, 'dir')

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(0)
  expect(sync.stderr).not.toContain('previous')
  expect(sync.stderr).not.toContain(shownPath(mine))

  expect(sync.stderr).toContain(
    `To delete the link, run:\n  ${linkDeleteCommand(staging)}`,
  )

  expect(existsSync(join(mine, 'previous/SKILL.md'))).toBe(true)
})

// The host folder became a link to a folder of the user's that holds a
// folder with the staging folder's name and an unrelated previous folder.
// The staging path then leads through a link, so sync names no previous
// folder and prints no command that would move the user's files.
test('sync gives no restore advice for a staging path that leads through a linked host folder', () => {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  interruptRemoval(cwd, 'afterRemove')
  const base = join(cwd, '.agents/skills')

  const [stage] = readdirSync(base).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )

  expect(stage).toBeDefined()
  const mine = join(cwd, 'mine')
  const theirs = join(mine, stage!, 'previous')
  mkdirSync(theirs, { recursive: true })
  writeFileSync(join(theirs, 'notes.md'), 'My notes.\n')
  renameSync(base, join(cwd, 'skills-before'))
  symlinkSync(mine, base, 'dir')

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(0)
  expect(sync.stderr).toContain('Left the folder')
  expect(sync.stderr).not.toContain('previous')
  expect(sync.stderr).not.toContain('mv ')
  expect(sync.stderr).not.toContain('Directory]::Move')
  expect(sync.stderr).not.toContain('rm -r')
  expect(sync.stderr).not.toContain('Remove-Item')

  expect(sync.stderr).toContain(
    'Its path leads through a link, so Atlas gives no command that deletes it.',
  )

  expect(readFileSync(join(theirs, 'notes.md'), 'utf8')).toBe('My notes.\n')
})

// An empty folder of the user's behind the link stays too, because Atlas
// removes an empty staging folder only through a path without a link.
test('sync keeps an empty folder that a linked host folder leads to at the staging path', () => {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  interruptRemoval(cwd, 'afterRemove')
  const base = join(cwd, '.agents/skills')

  const [stage] = readdirSync(base).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )

  expect(stage).toBeDefined()
  const mine = join(cwd, 'mine')
  const theirs = join(mine, stage!)
  mkdirSync(theirs, { recursive: true })
  renameSync(base, join(cwd, 'skills-before'))
  symlinkSync(mine, base, 'dir')

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(0)
  expect(sync.stderr).not.toContain('Removed its empty staging folder.')

  expect(sync.stderr).toContain(
    'Its path leads through a link, so Atlas gives no command that deletes it.',
  )

  expect(existsSync(theirs)).toBe(true)
})

// The removal stopped before it moved the copy, and a real folder with an
// unrelated previous folder took the staging folder's place. Its previous
// folder holds no entry the journal recorded for the copy, so sync does not
// call it the copy and prints no command that moves it.
test('sync gives no restore advice for a previous folder that the journal did not record', () => {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  interruptRemoval(cwd, 'afterWrite')
  const base = join(cwd, '.agents/skills')

  const [stage] = readdirSync(base).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )

  expect(stage).toBeDefined()
  const staging = join(base, stage!)
  rmSync(staging, { recursive: true })
  mkdirSync(join(staging, 'previous'), { recursive: true })
  writeFileSync(join(staging, 'previous/notes.md'), 'My notes.\n')

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(0)
  expect(sync.stderr).toContain('Left the folder')
  expect(sync.stderr).toContain('This folder may hold a skill copy.')
  expect(sync.stderr).not.toContain(folderDeleteCommand(staging))
  expect(sync.stderr).not.toContain('mv ')
  expect(sync.stderr).not.toContain('Directory]::Move')

  expect(readFileSync(join(staging, 'previous/notes.md'), 'utf8')).toBe(
    'My notes.\n',
  )
})

// A removal that stopped before it moved the copy, whose staging folder a
// copy of the project then replaced with one holding previous as given.
// Sync drops the journal and judges previous against the tree the journal
// recorded for the copy.
function replacedStaging(fill: (previous: string, copy: string) => void) {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  interruptRemoval(cwd, 'afterWrite')
  const base = join(cwd, '.agents/skills')

  const [stage] = readdirSync(base).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )

  expect(stage).toBeDefined()
  const staging = join(base, stage!)
  const copy = join(base, 'review-check')
  rmSync(staging, { recursive: true })
  const previous = join(staging, 'previous')
  fill(previous, copy)

  return { cwd, staging, previous, copy }
}

test('sync gives no restore advice for an empty previous folder', () => {
  const { cwd, previous } = replacedStaging((previous) =>
    mkdirSync(previous, { recursive: true }),
  )

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(0)
  expect(sync.stderr).not.toContain('"previous"')
  expect(sync.stderr).not.toContain('aside')
  expect(existsSync(previous)).toBe(true)
})

test('sync says that a previous folder with part of the copy gets no move command', () => {
  const { cwd, copy, staging } = replacedStaging((previous, copy) => {
    mkdirSync(previous, { recursive: true })
    cpSync(join(copy, 'SKILL.md'), join(previous, 'SKILL.md'))
  })

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(0)

  expect(sync.stderr).toContain(
    `Its "previous" folder may hold part of the skill copy that was at ${shownPath(copy)}. Atlas prints no command to move it back or delete the staging folder.`,
  )

  expect(sync.stderr).not.toContain(folderDeleteCommand(staging))
  expect(sync.stderr).not.toContain('mv ')
  expect(sync.stderr).not.toContain('Directory]::Move')
})

test('sync gives the move command for a previous folder with the whole copy', () => {
  const { cwd, previous, copy } = replacedStaging((previous, copy) =>
    cpSync(copy, previous, { recursive: true }),
  )

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(0)

  expect(sync.stderr).toContain(
    `Its "previous" folder holds the skill copy that was at ${shownPath(copy)} before the interrupted removal.\nMove any folder at ${shownPath(copy)} aside first. To restore the copy, run:\n  ${folderMoveCommand(previous, copy)}`,
  )
})

// In a personal profile, the host folder became a link to a folder of the
// user's with a folder of the staging folder's name. Doctor matches the
// journal by the path it recorded and, as sync does, gives no delete command
// for a folder that the linked host folder leads to.
test('doctor gives no delete command for a staging folder behind a linked host folder', () => {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  localSkill(cwd)
  expect(run(cwd, 'init', ...scope).code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex', ...scope)
      .code,
  ).toBe(0)

  interrupt(
    cwd,
    `removeSkill(process.cwd(), "review-check", { scope: "user", home: ${JSON.stringify(home)} }, { afterRemove: () => process.exit(75) })`,
    home,
  )

  const base = join(home, '.agents/skills')

  const [stage] = readdirSync(base).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )

  expect(stage).toBeDefined()
  const mine = join(home, 'mine')
  mkdirSync(join(mine, stage!), { recursive: true })
  writeFileSync(join(mine, stage!, 'notes.md'), 'My notes.\n')
  renameSync(base, join(home, 'skills-before'))
  symlinkSync(mine, base, 'dir')

  const doctor = run(cwd, 'doctor', ...scope).stdout

  expect(doctor).toContain(
    `Skill staging directory belongs to a recorded removal that this machine did not start, as in a copied project or profile. atlas sync --scope user --home ${shellArgument(home)} drops this record and leaves this folder. atlas sync changes no skill while a selected skill fails to load or to plan its install.\nIts path leads through a link, so Atlas gives no command that deletes it.`,
  )

  expect(doctor).not.toContain('rm -r')
  expect(doctor).not.toContain('Remove-Item')
})

// An install that stopped before it recorded its staging folder leaves a
// journal that recovery only drops. A host folder that the user then
// replaced with a link does not stop that, so a rerun runs normally.
test('sync drops an install journal without a staging identity behind a linked host folder', () => {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  interrupt(
    cwd,
    'installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { afterStaging: () => process.exit(75) })',
  )

  const base = join(cwd, '.agents/skills')
  const moved = join(cwd, 'moved-skills')
  renameSync(base, moved)
  symlinkSync(moved, base, 'dir')

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(0)

  expect(sync.stderr).toContain(
    'Discarded the record of an interrupted install',
  )

  expect(readdirSync(join(cwd, '.atlas/skill-transactions'))).toEqual([])
  expect(run(cwd, 'sync').code).toBe(0)
})

// A removal that stopped before it recorded its staging folder, with a
// staging folder that Atlas may enter but not list. Atlas cannot tell what
// it holds, so it keeps it without a command and drops the journal.
test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'sync drops a removal journal whose staging folder it cannot list',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    expect(run(cwd, 'init').code).toBe(0)

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
    ).toBe(0)

    interruptRemoval(cwd, 'afterStaging')
    const base = join(cwd, '.agents/skills')

    const [stage] = readdirSync(base).filter((name) =>
      name.startsWith('.atlas-staging-'),
    )

    expect(stage).toBeDefined()
    const staging = join(base, stage!)
    chmodSync(staging, 0o100)

    try {
      const sync = run(cwd, 'sync')
      expect(sync.code).toBe(0)

      expect(sync.stderr).toContain(
        'Atlas cannot read what it holds, so Atlas gives no command that deletes it.',
      )

      expect(existsSync(staging)).toBe(true)
      expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual([])
      expect(run(cwd, 'sync').code).toBe(0)
    } finally {
      chmodSync(staging, 0o700)
    }
  },
)

// A Claude removal stopped, and the Claude skill folder became a link to the
// Codex skill folder, which holds a folder of the user's with the staging
// folder's name. Doctor reaches that folder from both host folders. It
// matches the journal by the Claude path it recorded and, as sync does,
// gives no delete command for a folder that a link leads to.
test('doctor and sync agree on a staging folder that another host folder also reaches', () => {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  localSkill(cwd)
  expect(run(cwd, 'init', ...scope).code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'claude', ...scope)
      .code,
  ).toBe(0)

  interrupt(
    cwd,
    `removeSkill(process.cwd(), "review-check", { scope: "user", home: ${JSON.stringify(home)} }, { afterRemove: () => process.exit(75) })`,
    home,
  )

  const claude = join(home, '.claude/skills')

  const [stage] = readdirSync(claude).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )

  expect(stage).toBeDefined()
  const agents = join(home, '.agents/skills')
  const theirs = join(agents, stage!)
  mkdirSync(theirs, { recursive: true })
  writeFileSync(join(theirs, 'notes.md'), 'My notes.\n')
  renameSync(claude, join(home, 'claude-before'))
  symlinkSync(agents, claude, 'dir')

  const linked =
    'Its path leads through a link, so Atlas gives no command that deletes it.'

  const doctor = run(cwd, 'doctor', ...scope).stdout

  expect(doctor).toContain(
    `Skill staging directory belongs to a recorded removal that this machine did not start, as in a copied project or profile. atlas sync --scope user --home ${shellArgument(home)} drops this record and leaves this folder. atlas sync changes no skill while a selected skill fails to load or to plan its install.\n${linked}`,
  )

  expect(doctor).not.toContain('left from an interrupted run')
  expect(doctor).not.toContain('rm -r')
  expect(doctor).not.toContain('Remove-Item')

  const sync = run(cwd, 'sync', ...scope)
  expect(sync.code).toBe(0)
  expect(sync.stderr).toContain(linked)
  expect(readFileSync(join(theirs, 'notes.md'), 'utf8')).toBe('My notes.\n')
})

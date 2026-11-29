import { join } from 'node:path'
import {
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
  homesSupport,
  linkDeleteCommand,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, localSkill, run, interruptRemoval, instructions } =
  skillsSupport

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
  expect(sync.stderr).toBe('')
  expect(sync.code).toBe(0)

  expect(sync.stdout).toContain(
    `Left the folder ${shownPath(staging)} because Atlas cannot show that it created it.\nTo delete it, run:\n  ${folderDeleteCommand(staging)}`,
  )

  expect(sync.stdout).not.toContain('previous')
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
  expect(sync.stderr).toBe('')
  expect(sync.code).toBe(0)
  expect(sync.stdout).not.toContain('previous')
  expect(sync.stdout).not.toContain(shownPath(mine))

  expect(sync.stdout).toContain(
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
  expect(sync.stderr).toBe('')
  expect(sync.code).toBe(0)
  expect(sync.stdout).toContain('Left the folder')
  expect(sync.stdout).not.toContain('previous')
  expect(sync.stdout).not.toContain('mv ')
  expect(sync.stdout).not.toContain('Directory]::Move')
  expect(sync.stdout).not.toContain('rm -r')
  expect(sync.stdout).not.toContain('Remove-Item')

  expect(sync.stdout).toContain(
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
  expect(sync.stderr).toBe('')
  expect(sync.code).toBe(0)
  expect(sync.stdout).not.toContain('Removed its empty staging folder.')

  expect(sync.stdout).toContain(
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
  expect(sync.stderr).toBe('')
  expect(sync.code).toBe(0)
  expect(sync.stdout).toContain('Left the folder')
  expect(sync.stdout).not.toContain('"previous"')
  expect(sync.stdout).not.toContain('mv ')
  expect(sync.stdout).not.toContain('Directory]::Move')

  expect(readFileSync(join(staging, 'previous/notes.md'), 'utf8')).toBe(
    'My notes.\n',
  )
})

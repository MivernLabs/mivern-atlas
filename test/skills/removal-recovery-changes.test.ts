import { join } from 'node:path'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { pathValue } from '../../src/files/index.ts'
import { openJournal } from '../../src/skills/recovery/index.ts'
import { applyRemoval } from '../../src/skills/removal/index.ts'
import { SourceFolders } from '../../src/skills/source-holders.ts'
import { transactionRecords } from '../../src/skills/transactions/index.ts'
import {
  folderDeleteCommand,
  homesSupport,
  linkDeleteCommand,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

// What the user does between an interrupted skill remove and the next
// command: link the copy's path or its host folder elsewhere, add a link
// inside the copy or load a skill from inside the copy. Recovery never stops
// for good and never deletes what the user added or loads.
const { success, successWithWarnings } = skillsSupport
const { test } = homesSupport

const { fixture, homeFixture, localSkill, interrupt, instructions } =
  skillsSupport

// A skill installed for codex, with args for the scope, and the folders
// that hold its state and its copy.
function installed(user: boolean) {
  const cwd = fixture()
  const home = user ? homeFixture() : cwd
  const args = user ? ['--scope', 'user', '--home', home] : []
  localSkill(cwd)
  success(cwd, 'init', ...args)
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex', ...args)
  const copy = join(home, '.agents/skills/review-check')

  return { cwd, home, args, copy }
}

function removeStopped(
  setup: ReturnType<typeof installed>,
  hook: 'afterWrite' | 'afterRemove',
) {
  const scope = setup.args.length
    ? `{ scope: "user", home: ${JSON.stringify(setup.home)} }`
    : '{ scope: "project" }'

  interrupt(
    setup.cwd,
    `removeSkill(process.cwd(), "review-check", ${scope}, { ${hook}: () => process.exit(75) })`,
    setup.home,
  )
}

function journals(home: string) {
  const folder = join(home, '.atlas/skill-removals')

  return existsSync(folder) ? readdirSync(folder) : []
}

// A folder of the user's with one file in it.
function userFolder(home: string) {
  const mine = join(home, 'mine')
  mkdirSync(mine)
  writeFileSync(join(mine, 'notes.md'), 'Mine.\n')

  return mine
}

function rerunsSucceed(setup: ReturnType<typeof installed>) {
  const { cwd, args } = setup
  const first = successWithWarnings(cwd, 'sync', ...args)
  success(cwd, 'sync', ...args)

  expect(
    success(cwd, 'skill', 'remove', 'review-check', ...args).stdout,
  ).toContain('Skill review-check is not selected')

  return first
}

// The removal moved the copy into staging and deleted part of it. The user
// then put a link to a folder of theirs at the copy's path. Recovery deletes
// the staged files and leaves the link.
test.each([false, true])(
  'recovery leaves a link that replaced a moved copy (personal: %p)',
  (user) => {
    const setup = installed(user)
    removeStopped(setup, 'afterRemove')
    const mine = userFolder(setup.home)
    symlinkSync(mine, setup.copy, 'dir')

    expect(rerunsSucceed(setup).stderr).toContain(
      `Finished interrupted removal of skill copy at ${shownPath(setup.copy)}. Left what now sits at that path as it is.`,
    )

    expect(lstatSync(setup.copy).isSymbolicLink()).toBe(true)
    expect(readFileSync(join(mine, 'notes.md'), 'utf8')).toBe('Mine.\n')
    expect(journals(setup.home)).toEqual([])

    expect(
      readdirSync(join(setup.home, '.agents/skills')).filter((name) =>
        name.startsWith('.atlas'),
      ),
    ).toEqual([])
  },
)

// The user moved the host folder that held the staged copy and put a link to
// a folder of theirs in its place. The journal's staging folder is no longer
// at its path, so recovery drops the journal and leaves both folders.
test.each([false, true])(
  'recovery drops a moved removal whose host folder became a link (personal: %p)',
  (user) => {
    const setup = installed(user)
    removeStopped(setup, 'afterRemove')
    const mine = userFolder(setup.home)
    const skills = join(setup.home, '.agents/skills')
    renameSync(skills, join(setup.home, 'saved-skills'))
    symlinkSync(mine, skills, 'dir')

    rerunsSucceed(setup)

    expect(readdirSync(mine)).toEqual(['notes.md'])
    expect(journals(setup.home)).toEqual([])
  },
)

// The removal stopped before it moved the copy. The user then added a link
// inside it. Recovery keeps the copy, as for an added file.
test('recovery keeps a copy that gained a link before the move', () => {
  const setup = installed(false)
  removeStopped(setup, 'afterWrite')
  const mine = userFolder(setup.home)
  const link = join(setup.copy, 'linked.md')
  symlinkSync(join(mine, 'notes.md'), link)

  // Windows PowerShell 5.1 can follow a link that Remove-Item meets, so on
  // Windows the advice deletes the link first.
  const advice =
    process.platform === 'win32'
      ? `Windows PowerShell 5.1 can delete the files a link points to, so first delete the links in it:\n  ${linkDeleteCommand(link)}\nThen delete the folder.`
      : `To delete it, run:\n  ${folderDeleteCommand(setup.copy)}`

  expect(rerunsSucceed(setup).stderr).toContain(
    `Kept skill copy at ${shownPath(setup.copy)} from an interrupted removal because it changed after the removal was interrupted.\n${advice}`,
  )

  expect(readFileSync(join(setup.copy, 'SKILL.md'), 'utf8')).toBe(instructions)
  expect(lstatSync(join(setup.copy, 'linked.md')).isSymbolicLink()).toBe(true)
  expect(readFileSync(join(mine, 'notes.md'), 'utf8')).toBe('Mine.\n')
  expect(journals(setup.home)).toEqual([])
})

test('recovery leaves a file that replaced an unmoved copy without a delete command', () => {
  const setup = installed(false)
  removeStopped(setup, 'afterWrite')
  renameSync(setup.copy, join(setup.home, 'copy-aside'))
  writeFileSync(setup.copy, 'Mine.\n')

  const result = rerunsSucceed(setup)

  expect(result.stderr).toContain(
    `Kept skill copy at ${shownPath(setup.copy)} from an interrupted removal because it changed after the removal was interrupted.`,
  )

  skillsSupport.expectNoOutput(result, 'To delete')
  expect(readFileSync(setup.copy, 'utf8')).toBe('Mine.\n')
  expect(journals(setup.home)).toEqual([])
})

test('recovery gives a command that deletes only a link at an unmoved copy path', () => {
  const setup = installed(false)
  removeStopped(setup, 'afterWrite')
  const mine = userFolder(setup.home)
  renameSync(setup.copy, join(setup.home, 'copy-aside'))
  symlinkSync(mine, setup.copy, 'dir')

  const sync = rerunsSucceed(setup)

  expect(sync.stderr).toContain(
    `To delete the link, run:\n  ${linkDeleteCommand(setup.copy)}`,
  )

  expect(lstatSync(setup.copy).isSymbolicLink()).toBe(true)
  expect(readFileSync(join(mine, 'notes.md'), 'utf8')).toBe('Mine.\n')
})

// The removal stopped before it moved the copy. The user then linked the
// copy's host folder to the folder that holds it. Atlas does not move a copy
// through a link, so recovery keeps it.
test('recovery keeps an unmoved copy whose host folder became a link', () => {
  const setup = installed(true)
  removeStopped(setup, 'afterWrite')
  const skills = join(setup.home, '.agents/skills')
  const saved = join(setup.home, 'saved-skills')
  renameSync(skills, saved)
  symlinkSync(saved, skills, 'dir')

  const first = rerunsSucceed(setup)

  expect(first.stderr).toContain(
    `Kept skill copy at ${shownPath(setup.copy)} from an interrupted removal because its path now leads through a link.`,
  )

  skillsSupport.expectNoOutput(first, 'To delete')

  expect(readFileSync(join(saved, 'review-check/SKILL.md'), 'utf8')).toBe(
    instructions,
  )

  expect(journals(setup.home)).toEqual([])
})

// skill add loads a skill from a folder inside a copy whose removal stopped
// before the move. Recovery keeps that copy, so the source stays.
test('recovery keeps an unmoved copy that holds the source skill add loads', () => {
  const cwd = fixture()
  const nested = join(localSkill(cwd), 'nested')
  mkdirSync(nested)

  writeFileSync(
    join(nested, 'SKILL.md'),
    instructions.replace('name: review-check', 'name: nested-check'),
  )

  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  const copy = join(cwd, '.agents/skills/review-check')
  removeStopped({ cwd, home: cwd, args: [], copy }, 'afterWrite')

  const added = successWithWarnings(
    cwd,
    'skill',
    'add',
    './.agents/skills/review-check/nested',
    '--host',
    'codex',
  )

  expect(added.stderr).toContain(
    `Kept skill copy at ${shownPath(copy)} from an interrupted removal. Removed the .atlas-skill.json file that Atlas added to it. This folder holds the source of the selected skill "nested-check". Leave it in place.`,
  )

  skillsSupport.expectNoOutput(added, 'To delete')
  skillsSupport.expectNoOutput(added, 'rm -r')
  skillsSupport.expectNoOutput(added, 'Remove-Item')

  expect(existsSync(join(copy, 'nested/SKILL.md'))).toBe(true)

  expect(existsSync(join(cwd, '.agents/skills/nested-check/SKILL.md'))).toBe(
    true,
  )

  expect(journals(cwd)).toEqual([])
  success(cwd, 'sync')
  expect(existsSync(join(copy, 'nested/SKILL.md'))).toBe(true)
})

test('restore of a kept removal reports the entry that arrived during a busy move', () => {
  const setup = installed(false)
  removeStopped(setup, 'afterWrite')
  const root = pathValue(setup.cwd)
  const record = transactionRecords(root, 'project')[0]

  if (!record) throw new Error('Missing removal record.')

  const journal = openJournal(root, 'project', record)

  if (!journal) throw new Error('Missing removal journal.')

  renameSync(setup.copy, journal.backup)
  let calls = 0

  let thrown: unknown

  try {
    applyRemoval(root, { scope: 'project', flags: undefined }, journal, {
      readers: () => new Set(),
      loading: new SourceFolders().add(journal.backup, 'another-skill'),
      move: {
        platform: 'win32',
        rename(_, to) {
          calls++
          mkdirSync(to)
          writeFileSync(join(to, 'notes.md'), 'Mine.\n')
          throw Object.assign(new Error('busy'), { code: 'WIN32_32' })
        },
      },
    })
  } catch (error) {
    thrown = error
  }

  expect(thrown).toBeInstanceOf(Error)

  expect((thrown as Error).message).toContain(
    `Check this entry: ${shownPath(setup.copy)}. Atlas keeps the journal.`,
  )

  expect((thrown as Error).message).toContain('Then run atlas sync')

  expect(calls).toBe(1)
  expect(readFileSync(join(setup.copy, 'notes.md'), 'utf8')).toBe('Mine.\n')

  expect(readFileSync(join(journal.backup, 'SKILL.md'), 'utf8')).toBe(
    instructions,
  )

  expect(journals(setup.home)).toHaveLength(1)
})

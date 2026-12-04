import { join } from 'node:path'
import {
  readdirSync,
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  rmdirSync,
  rmSync,
  renameSync,
  symlinkSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  diagnosticRow,
  folderDeleteCommand,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'
import { fileIdentity } from '../../src/files/index.ts'

const { success, successWithWarnings, expectNoOutput } = skillsSupport
const { test } = homesSupport

const { fixture, localSkill, run, interrupt, interruptRemoval, instructions } =
  skillsSupport

const empty = { schema: 1, skills: {} }

function json(path: string) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function install(cwd: string) {
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
}

// Install journals and removal journals, which live in separate folders.
function transactions(cwd: string) {
  return ['skill-transactions', 'skill-removals'].flatMap((folder) =>
    existsSync(join(cwd, '.atlas', folder))
      ? readdirSync(join(cwd, '.atlas', folder))
      : [],
  )
}

function staging(cwd: string) {
  return readdirSync(join(cwd, '.agents/skills')).filter((name) =>
    name.startsWith('.atlas'),
  )
}

const copy = (cwd: string) =>
  existsSync(join(cwd, '.agents/skills/review-check/SKILL.md'))

const leftFolder = 'because Atlas cannot show that it created it.'

const emptied = 'Removed its empty staging folder.'

const sourceKept =
  "from an interrupted removal because it is the skill's source folder. Removed the .atlas-skill.json file that Atlas added to it."

test('a removal interrupted between the selection and lock writes finishes on sync and a rerun', () => {
  const cwd = fixture()
  install(cwd)
  interruptRemoval(cwd, 'afterSelections')
  expect(json(join(cwd, 'atlas.skills.json'))).toEqual(empty)

  expect(json(join(cwd, 'atlas.skills.lock.json')).skills).toHaveProperty(
    'review-check',
  )

  const sync = success(cwd, 'sync')
  expect(sync.stdout).toContain('Finished interrupted removal')
  expect(copy(cwd)).toBe(false)
  expect(transactions(cwd)).toEqual([])
  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(0)

  expect(doctor.stdout).toContain(
    'Skill "review-check" has a lock entry but no selection. Run atlas skill remove review-check to clear it.',
  )

  success(cwd, 'skill', 'remove', 'review-check')
  expect(json(join(cwd, 'atlas.skills.lock.json'))).toEqual(empty)
  expect(json(join(cwd, '.atlas/skill-installs.json'))).toEqual(empty)
  expect(run(cwd, 'doctor').stdout).not.toContain('lock entry but no selection')
})

test('a removal rerun after the same interruption finishes without a sync', () => {
  const cwd = fixture()
  install(cwd)
  interruptRemoval(cwd, 'afterSelections')
  const removed = success(cwd, 'skill', 'remove', 'review-check')
  expect(removed.stdout).toContain('Finished interrupted removal')
  expect(copy(cwd)).toBe(false)
  expect(json(join(cwd, 'atlas.skills.lock.json'))).toEqual(empty)
  expect(run(cwd, 'doctor').code).toBe(0)
})

test('a removal interrupted before it records its staging folder is discarded', () => {
  const cwd = fixture()
  install(cwd)
  interruptRemoval(cwd, 'afterStaging')
  expect(transactions(cwd)).toHaveLength(1)
  expect(staging(cwd)).toHaveLength(1)
  const preview = success(cwd, 'sync', '--dry-run')

  expect(preview.stdout).toContain(
    'Would discard the record of an interrupted removal',
  )

  expect(preview.stdout).toContain('Would remove its empty staging folder.')
  expect(staging(cwd)).toHaveLength(1)
  const sync = success(cwd, 'sync')

  expect(sync.stdout).toContain(
    'Discarded the record of an interrupted removal',
  )

  expect(sync.stdout).toContain(emptied)
  expect(transactions(cwd)).toEqual([])
  // The journal names no staging identity, so Atlas cannot show that it
  // created the folder. rmdir removes it only because it is empty.
  expect(staging(cwd)).toEqual([])
  // The removal stopped before the state write, so the skill stays.
  expect(copy(cwd)).toBe(true)
  expect(run(cwd, 'doctor').code).toBe(0)
  success(cwd, 'skill', 'remove', 'review-check')
  expect(copy(cwd)).toBe(false)
})

test('recovery leaves a folder with content at a staging path it has no identity for', () => {
  const cwd = fixture()
  install(cwd)
  interruptRemoval(cwd, 'afterStaging')
  const [name] = staging(cwd)
  const folder = join(cwd, '.agents/skills', name!)
  rmdirSync(folder)
  mkdirSync(folder)
  writeFileSync(join(folder, 'notes.md'), 'Mine.\n')
  const identity = fileIdentity(folder)
  const sync = successWithWarnings(cwd, 'sync')
  expect(sync.stderr).toContain(leftFolder)

  expect(sync.stderr).not.toContain(folderDeleteCommand(folder))

  expect(transactions(cwd)).toEqual([])
  expect(fileIdentity(folder)).toBe(identity)
  expect(readFileSync(join(folder, 'notes.md'), 'utf8')).toBe('Mine.\n')
  expect(copy(cwd)).toBe(true)
})

test.each(['blocked', 'clear'] as const)(
  'remove reports the discarded record when its first run finds the copy path %s',
  (pathState) => {
    const cwd = fixture()
    install(cwd)
    interruptRemoval(cwd, 'afterStaging')
    expect(transactions(cwd)).toHaveLength(1)

    const base = join(cwd, '.agents/skills')
    const destination = join(base, 'review-check')
    const [name] = staging(cwd)
    const folder = join(base, name!)
    const notes = join(folder, 'notes.md')
    writeFileSync(notes, 'Mine.\n')

    const doctor = run(cwd, 'doctor')

    expect(doctor.stdout).toContain(
      'atlas sync drops this record and leaves this folder.',
    )

    expect(doctor.stdout).not.toContain(folderDeleteCommand(folder))

    const preview = successWithWarnings(cwd, 'sync', '--dry-run')

    const expected = preview.stderr
      .trim()
      .replace('Would discard', 'Discarded')
      .replace('Would leave', 'Left')

    expect(expected).toContain('Discarded the record of an interrupted removal')
    expect(expected).toContain(shownPath(folder))
    expect(expected).toContain(leftFolder)
    expect(preview.stderr).not.toContain(folderDeleteCommand(folder))

    const args = ['skill', 'remove', 'review-check']
    const saved = join(cwd, 'copy-aside')
    const blocker = join(cwd, 'file-aside')
    const obstruction = `A file occupies the recorded skill copy path ${shownPath(destination)}.`
    renameSync(destination, saved)
    writeFileSync(destination, 'Blocker.\n')

    const dry = run(cwd, ...args, '--dry-run')
    expect(dry.code).toBe(1)
    expect(dry.stderr).toContain(obstruction)
    expect(dry.stderr).toContain(preview.stderr.trim())

    expect(dry.stderr.indexOf('Would discard')).toBeLessThan(
      dry.stderr.indexOf(obstruction),
    )

    expectNoOutput(dry, folderDeleteCommand(folder))
    expect(transactions(cwd)).toHaveLength(1)

    if (pathState === 'blocked') {
      const failed = run(cwd, ...args)
      expect(failed.code).toBe(1)
      expect(failed.stderr).toContain(obstruction)
      expect(failed.stderr).toContain(expected)
      expectNoOutput(failed, folderDeleteCommand(folder))
      expect(transactions(cwd)).toEqual([])
      expect(readFileSync(destination, 'utf8')).toBe('Blocker.\n')
    }

    renameSync(destination, blocker)
    renameSync(saved, destination)
    const removed = successWithWarnings(cwd, ...args)

    if (pathState === 'clear') {
      expect(removed.stderr.trim()).toBe(expected)
    } else {
      expectNoOutput(removed, 'Discarded the record')
    }

    expectNoOutput(removed, folderDeleteCommand(folder))
    expect(transactions(cwd)).toEqual([])
    expect(copy(cwd)).toBe(false)
    expect(readFileSync(notes, 'utf8')).toBe('Mine.\n')
  },
)

test('a removal rerun after the lock write reports the finished removal', () => {
  const cwd = fixture()
  install(cwd)
  interruptRemoval(cwd, 'afterWrite')
  const removed = success(cwd, 'skill', 'remove', 'review-check')

  expect(removed.stdout).toContain(
    'Finished interrupted removal of skill copy at',
  )

  expect(removed.stdout).toContain(
    'Skill review-check has no selection or lock entry in this project, so its removal is complete.',
  )

  expect(copy(cwd)).toBe(false)
  expect(transactions(cwd)).toEqual([])
  expect(run(cwd, 'doctor').code).toBe(0)

  const hosts = fixture()
  localSkill(hosts)
  success(hosts, 'init')
  const add = ['skill', 'add', './review-check', '--host', 'codex']
  success(hosts, ...add, '--host', 'claude')

  interrupt(
    hosts,
    'removeSkill(process.cwd(), "review-check", { scope: "project", hosts: ["codex"] }, { afterWrite: () => process.exit(75) })',
  )

  const rerun = success(
    hosts,
    'skill',
    'remove',
    'review-check',
    '--host',
    'codex',
  )

  expect(rerun.stdout).toContain(
    'Finished interrupted removal of skill copy at',
  )

  expect(rerun.stdout).toContain(
    'Skill review-check is not selected for codex, so its removal for it is complete. It stays selected for claude.',
  )

  expect(copy(hosts)).toBe(false)

  expect(existsSync(join(hosts, '.claude/skills/review-check/SKILL.md'))).toBe(
    true,
  )
})

test('recovery keeps a journaled copy that now contains the skill source', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  mkdirSync(join(source, 'inner'))
  writeFileSync(join(source, 'inner/SKILL.md'), instructions)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  interruptRemoval(cwd, 'afterWrite')
  renameSync(source, join(cwd, 'previous-source'))
  symlinkSync(join(cwd, '.agents/skills/review-check/inner'), source, 'dir')
  const preview = successWithWarnings(cwd, 'sync', '--dry-run')
  expect(preview.stderr).toContain('Would keep skill copy at')

  expect(preview.stderr).toContain(
    sourceKept.replace('Removed', 'Would remove'),
  )

  const sync = successWithWarnings(cwd, 'sync')
  expect(sync.stderr).toContain('Kept skill copy at')
  expect(sync.stderr).toContain(sourceKept)
  expect(transactions(cwd)).toEqual([])
  expect(staging(cwd)).toEqual([])
  expect(readFileSync(join(source, 'SKILL.md'), 'utf8')).toBe(instructions)

  expect(readdirSync(join(cwd, '.agents/skills/review-check')).sort()).toEqual([
    'SKILL.md',
    'inner',
  ])
})

test('an install interrupted before it records its staging folder is discarded', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')

  interrupt(
    cwd,
    'installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { afterStaging: () => process.exit(75) })',
  )

  expect(transactions(cwd)).toHaveLength(1)
  expect(staging(cwd)).toHaveLength(1)
  const sync = success(cwd, 'sync')

  expect(sync.stdout).toContain(
    'Discarded the record of an interrupted install',
  )

  expect(sync.stdout).toContain(emptied)
  expect(transactions(cwd)).toEqual([])
  expect(staging(cwd)).toEqual([])

  const added = success(
    cwd,
    'skill',
    'add',
    './review-check',
    '--host',
    'codex',
  )

  expect(added.stdout).toContain('install:')
  expect(copy(cwd)).toBe(true)
  expect(run(cwd, 'doctor').code).toBe(0)
})

test('an update interrupted before it records its staging folder keeps the installed copy', () => {
  const cwd = fixture()
  install(cwd)
  const target = join(cwd, '.agents/skills/review-check/SKILL.md')
  const installed = readFileSync(target, 'utf8')
  writeFileSync(join(cwd, 'review-check/SKILL.md'), `${installed}\nUpdated.\n`)

  interrupt(
    cwd,
    'installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { afterStaging: () => process.exit(75) })',
  )

  expect(staging(cwd)).toHaveLength(1)
  expect(readFileSync(target, 'utf8')).toBe(installed)

  const added = success(
    cwd,
    'skill',
    'add',
    './review-check',
    '--host',
    'codex',
  )

  expect(added.stdout).toContain(
    'Discarded the record of an interrupted install',
  )

  expect(added.stdout).toContain(emptied)
  expect(added.stdout).toContain('update:')
  expect(transactions(cwd)).toEqual([])
  expect(staging(cwd)).toEqual([])
  expect(readFileSync(target, 'utf8')).toBe(`${installed}\nUpdated.\n`)
  expect(run(cwd, 'doctor').code).toBe(0)
})

// A --host removal stopped after its state write. Before the rerun, the
// Claude folder became a link to the codex folder, so Claude now reads the
// journaled copy. Recovery applies the remaining-host check of a fresh
// removal and keeps it.
test('recovery keeps a journaled copy that a remaining host now reads through a link', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')

  success(
    cwd,
    'skill',
    'add',
    './review-check',
    '--host',
    'codex',
    '--host',
    'claude',
  )

  interrupt(
    cwd,
    'removeSkill(process.cwd(), "review-check", { scope: "project", hosts: ["codex"] }, { afterWrite: () => process.exit(75) })',
  )

  renameSync(join(cwd, '.claude/skills'), join(cwd, 'saved-claude-skills'))
  symlinkSync(join(cwd, '.agents/skills'), join(cwd, '.claude/skills'), 'dir')

  const rerun = successWithWarnings(
    cwd,
    'skill',
    'remove',
    'review-check',
    '--host',
    'codex',
  )

  expect(rerun.stderr).toContain(
    'from an interrupted removal because other selected hosts read it.',
  )

  expect(rerun.stdout).toContain(
    'Skill review-check is not selected for codex, so its removal for it is complete. It stays selected for claude.',
  )

  expect(
    readFileSync(join(cwd, '.claude/skills/review-check/SKILL.md'), 'utf8'),
  ).toBe(instructions)

  expect(transactions(cwd)).toEqual([])
  expect(staging(cwd)).toEqual([])
})

// Sync finishes the removal first, so the rerun finds nothing left. With
// --host the skill stays selected, so the rerun can tell that the removal
// for codex is complete. Without it, no trace of the skill is left.
test.each([[[]], [['--host', 'codex']]])(
  'a removal rerun after sync finished it changes nothing (%p)',
  (hosts) => {
    const cwd = fixture()
    localSkill(cwd)
    success(cwd, 'init')

    success(
      cwd,
      'skill',
      'add',
      './review-check',
      '--host',
      'codex',
      '--host',
      'claude',
    )

    const selected = hosts.length > 0 ? ', hosts: ["codex"]' : ''

    interrupt(
      cwd,
      `removeSkill(process.cwd(), "review-check", { scope: "project"${selected} }, { afterWrite: () => process.exit(75) })`,
    )

    expect(success(cwd, 'sync').stdout).toContain(
      'Finished interrupted removal',
    )

    const rerun = success(cwd, 'skill', 'remove', 'review-check', ...hosts)

    expect(rerun.stdout).toBe(
      hosts.length > 0
        ? 'Skill review-check is not selected for codex, so its removal for it is complete. It stays selected for claude.\n'
        : 'Skill review-check is not selected in this project. Nothing to remove.\n',
    )

    expect(copy(cwd)).toBe(false)
  },
)

// Atlas 0.2.0 sync took a removal journal for an install journal and
// dropped it. Removal journals now live where 0.2.0 does not look, and a copy
// left without its journal is an orphan that doctor reports.
test('doctor reports a marked copy of a deselected skill that lost its removal journal', () => {
  const cwd = fixture()
  install(cwd)
  interruptRemoval(cwd, 'afterWrite')
  expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toHaveLength(1)
  expect(readdirSync(join(cwd, '.atlas/skill-transactions'))).toEqual([])
  const folder = join(cwd, '.agents/skills/review-check')

  expect(run(cwd, 'doctor').stdout).toMatch(
    diagnosticRow(
      'warn',
      '.agents/skills/review-check/.atlas-skill.json',
      'Skill copy "review-check" holds an Atlas ownership file, but the skill is not selected for this folder. Run atlas sync to finish its recorded removal.',
    ),
  )

  // What Atlas 0.2.0 sync did to the journal.
  for (const name of readdirSync(join(cwd, '.atlas/skill-removals')))
    rmSync(join(cwd, '.atlas/skill-removals', name))
  for (const name of staging(cwd)) rmdirSync(join(cwd, '.agents/skills', name))

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(0)

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      `.agents/skills/review-check/.atlas-skill.json`,
      `Skill copy "review-check" holds an Atlas ownership file, but the skill is not selected for this folder. Atlas did not delete it because it cannot show that it created it on this machine.\nTo delete it, run:\n  ${folderDeleteCommand(folder)}`,
    ),
  )

  expectNoOutput(success(cwd, 'sync'), 'Removed')
  expect(copy(cwd)).toBe(true)

  const file = join(folder, 'SKILL.md')
  const edited = instructions + '\nKeep this local edit.\n'
  writeFileSync(file, edited)

  const editedDoctor = success(cwd, 'doctor').stdout

  expect(editedDoctor).toContain(
    `The copy has local edits. Back it up before you delete it.\nTo delete it, run:\n  ${folderDeleteCommand(folder)}`,
  )

  for (const flags of [['--dry-run'], []]) {
    expect(success(cwd, 'sync', ...flags).stdout).not.toMatch(/remove/i)
    expect(readFileSync(file, 'utf8')).toBe(edited)
  }
})

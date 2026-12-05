import { join } from 'node:path'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmdirSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  folderDeleteCommand,
  folderMoveCommand,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test, directory } = homesSupport

const { fixture, localSkill, interrupt, interruptRemoval, instructions, run } =
  skillsSupport

const { success, successWithWarnings } = skillsSupport

function copiedProject(cwd: string) {
  const copied = join(directory('atlas-copied-'), 'copy')
  cpSync(cwd, copied, { recursive: true, verbatimSymlinks: true })
  const base = join(copied, '.agents/skills')

  const stage = readdirSync(base).find((name) =>
    name.startsWith('.atlas-staging-'),
  )

  expect(stage).toBeDefined()

  return { copied, base, staging: join(base, stage!) }
}

const reselectAdvice =
  'If the skill is no longer selected, run atlas skill add again with the original source and options after restoring it to clear the unselected copy warning in doctor.'

const editedRestoreAdvice =
  'Before re-adding an edited copy, move it outside the host skill folders and keep it as a backup. To install those edits, apply them to the skill source before you run the command. If you cannot change the source, keep the backup.'

function expectManualAdvice(
  output: string,
  staging: string,
  copy: string,
  occupied: boolean,
) {
  const path = shownPath(copy)

  const condition = 'If "previous" holds the skill copy you want, '

  expect(output).toContain(
    occupied
      ? `${condition}move the entry at ${path} aside, then move "previous" to ${path}.`
      : `${condition}move it back to ${path} once that path is vacant.`,
  )

  expect(output).toContain(
    'The "previous" folder may hold only part of the copy.',
  )

  expect(output).toContain(reselectAdvice)
  expect(output).toContain('Atlas prints no command to delete this folder.')
  expect(output).not.toContain('Move it aside first.')

  expect(output).not.toContain(
    folderMoveCommand(join(staging, 'previous'), copy),
  )

  expect(output).not.toContain(folderDeleteCommand(staging))
}

test.each(['vacant', 'occupied'] as const)(
  'doctor gives manual restore advice after sync drops a copied removal when the copy path is %s',
  (destination) => {
    const cwd = fixture()
    localSkill(cwd)
    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    interruptRemoval(cwd, 'afterWrite')

    const { copied, base, staging } = copiedProject(cwd)
    const copy = join(base, 'review-check')
    const previous = join(staging, 'previous')
    const records = join(copied, '.atlas/skill-removals')
    renameSync(copy, previous)

    const occupied = destination === 'occupied'

    if (occupied) {
      mkdirSync(copy)
      writeFileSync(join(copy, 'notes.md'), 'Keep this entry.\n')
    }

    const restore = folderMoveCommand(previous, copy)
    const recordedAdvice = `Its "previous" folder holds the skill copy that was at ${shownPath(copy)} before the interrupted removal.\nMove any folder at ${shownPath(copy)} aside first. To restore the copy, run:\n  ${restore}\n${reselectAdvice}`

    const before = success(copied, 'doctor').stdout
    expect(before).toContain(recordedAdvice)
    expect(before).not.toContain(folderDeleteCommand(staging))

    const preview = successWithWarnings(copied, 'sync', '--dry-run').stderr
    expect(preview).toContain(recordedAdvice)
    expect(preview).not.toContain(folderDeleteCommand(staging))
    expect(readdirSync(records)).toHaveLength(1)

    const sync = successWithWarnings(copied, 'sync').stderr
    expect(sync).toContain(recordedAdvice)
    expect(sync).not.toContain(folderDeleteCommand(staging))
    expect(readdirSync(records)).toEqual([])
    expect(readFileSync(join(previous, 'SKILL.md'), 'utf8')).toBe(instructions)
    expect(existsSync(copy)).toBe(occupied)

    if (occupied) {
      expect(readFileSync(join(copy, 'notes.md'), 'utf8')).toBe(
        'Keep this entry.\n',
      )
    }

    const after = success(copied, 'doctor').stdout
    expectManualAdvice(after, staging, copy, occupied)

    if (occupied) {
      renameSync(copy, join(copied, 'copy-aside'))
      const vacant = success(copied, 'doctor').stdout
      expectManualAdvice(vacant, staging, copy, false)
      expect(vacant).not.toContain('move the entry at')
    }

    renameSync(previous, copy)
    success(copied, 'skill', 'add', './review-check', '--host', 'codex')
    const restored = success(copied, 'doctor').stdout
    expect(restored).not.toContain('holds an Atlas ownership file')
    expect(restored).not.toContain(folderDeleteCommand(copy))
    expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(instructions)
  },
)

test('the restore steps reinstall a skill with edits from the staged copy', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  interruptRemoval(cwd, 'afterWrite')

  const { copied, base, staging } = copiedProject(cwd)
  const copy = join(base, 'review-check')
  const previous = join(staging, 'previous')
  renameSync(copy, previous)

  const sync = successWithWarnings(copied, 'sync').stderr
  expect(sync).toContain(editedRestoreAdvice)

  const edited = instructions + '\nKeep this local edit.\n'
  writeFileSync(join(previous, 'SKILL.md'), edited)

  const doctor = success(copied, 'doctor').stdout
  expectManualAdvice(doctor, staging, copy, false)
  expect(doctor).toContain(editedRestoreAdvice)

  renameSync(previous, copy)
  rmdirSync(staging)

  const refused = run(
    copied,
    'skill',
    'add',
    './review-check',
    '--host',
    'codex',
  )

  expect(refused.code).toBe(1)

  expect(refused.stderr).toContain(
    'has local edits, so back it up before reinstalling.',
  )

  const backup = join(copied, 'review-check-backup')
  renameSync(copy, backup)
  cpSync(join(backup, 'SKILL.md'), join(copied, 'review-check/SKILL.md'))
  success(copied, 'skill', 'add', './review-check', '--host', 'codex')

  expect(success(copied, 'doctor').stdout).not.toContain('warning')
  expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(edited)
  expect(readFileSync(join(backup, 'SKILL.md'), 'utf8')).toBe(edited)
})

test('doctor gives no restore step for a copied install that left only staged files', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')

  interrupt(
    cwd,
    'installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { afterStagedFile: () => process.exit(75) })',
  )

  const { copied, base, staging } = copiedProject(cwd)
  const copy = join(base, 'review-check')
  const restore = folderMoveCommand(join(staging, 'staged'), copy)

  const before = success(copied, 'doctor').stdout

  expect(before).toContain(
    'atlas sync drops this record and leaves this folder.',
  )

  expect(before).not.toContain(restore)
  expect(before).not.toContain(folderDeleteCommand(staging))

  const sync = successWithWarnings(copied, 'sync').stderr
  expect(sync).toContain('Left the folder')
  expect(sync).not.toContain(restore)
  expect(sync).not.toContain(folderDeleteCommand(staging))
  expect(readdirSync(join(copied, '.atlas/skill-transactions'))).toEqual([])
  expect(readdirSync(join(staging, 'staged')).length).toBeGreaterThan(0)
  expect(existsSync(copy)).toBe(false)

  const after = success(copied, 'doctor').stdout
  expect(after).toContain('This folder may hold a skill copy.')
  expect(after).not.toContain('holds the skill copy you want')
  expect(after).not.toContain(reselectAdvice)
  expect(after).not.toContain(restore)
  expect(after).not.toContain(folderDeleteCommand(staging))
})

test('doctor derives the sibling with dots and dashes and detects a file there', () => {
  const cwd = fixture()
  success(cwd, 'init')
  const base = join(cwd, '.agents/skills')
  const copy = join(base, 'review.check-v2')

  const staging = join(
    base,
    '.atlas-staging-review.check-v2.11111111-1111-4111-8111-111111111111',
  )

  mkdirSync(join(staging, 'previous'), { recursive: true })
  writeFileSync(join(staging, 'previous/SKILL.md'), instructions)
  writeFileSync(copy, 'Occupied.\n')

  expectManualAdvice(success(cwd, 'doctor').stdout, staging, copy, true)
})

test('restoring previous leaves staged files without another restore step', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  const base = join(cwd, '.agents/skills')
  const copy = join(base, 'review-check')

  const staging = join(
    base,
    '.atlas-staging-review-check.11111111-1111-4111-8111-111111111111',
  )

  const previous = join(staging, 'previous')
  const staged = join(staging, 'staged')
  mkdirSync(staged, { recursive: true })

  writeFileSync(
    join(staged, 'SKILL.md'),
    instructions + '\nUnfinished update.\n',
  )

  renameSync(copy, previous)

  const doctor = run(cwd, 'doctor').stdout
  expectManualAdvice(doctor, staging, copy, false)
  expect(doctor).not.toContain('If "staged"')

  renameSync(previous, copy)
  success(cwd, 'sync')
  expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(instructions)
  expect(existsSync(join(staged, 'SKILL.md'))).toBe(true)

  const after = success(cwd, 'doctor').stdout
  expect(after).toContain('This folder may hold a skill copy.')
  expect(after).not.toContain('holds the skill copy you want')
  expect(after).not.toContain(reselectAdvice)
  expect(after).not.toContain('move the entry at')
})

test.each(['vacant', 'occupied'] as const)(
  'doctor lowercases a case-renamed staging name when the copy path is %s',
  (destination) => {
    const cwd = fixture()
    success(cwd, 'init')
    const base = join(cwd, '.agents/skills')
    const copy = join(base, 'review-check')

    const staging = join(
      base,
      '.atlas-staging-REVIEW-CHECK.ABCDEF01-2345-4678-8ABC-DEF012345678',
    )

    mkdirSync(join(staging, 'previous'), { recursive: true })
    writeFileSync(join(staging, 'previous/SKILL.md'), instructions)

    const occupied = destination === 'occupied'

    if (occupied) writeFileSync(copy, 'Occupied.\n')

    const doctor = success(cwd, 'doctor').stdout
    expectManualAdvice(doctor, staging, copy, occupied)
    expect(doctor).not.toContain(shownPath(join(base, 'REVIEW-CHECK')) + '.')
  },
)

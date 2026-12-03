import { join } from 'node:path'
import {
  chmodSync,
  cpSync,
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
  folderMoveCommand,
  homesSupport,
  keptRemovalSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test, directory } = homesSupport
const { personalCopy } = keptRemovalSupport

const { fixture, localSkill, run, interrupt, interruptRemoval, instructions } =
  skillsSupport

const prefix = '.atlas-staging-'
const skipChmod = process.platform === 'win32' || process.getuid?.() === 0

function caseInsensitiveDisk() {
  const folder = fixture()
  writeFileSync(join(folder, 'probe'), '')

  return existsSync(join(folder, 'PROBE'))
}

const ignoresCase = caseInsensitiveDisk()

const left =
  'Skill staging directory is left from an interrupted run. Confirm no Atlas process is running.'

const previousAdvice =
  'This folder may hold a skill copy. Atlas prints no command to delete this folder.'

const previousStopHook = `{
  exchange: () => false,
  rename(from, to) {
    require("node:fs").renameSync(from, to);
    if (require("node:path").basename(to) === "previous") process.exit(75);
  },
}`

function onlyStaging(base: string) {
  const [stage] = readdirSync(base).filter((name) => name.startsWith(prefix))
  expect(stage).toBeDefined()

  return join(base, stage!)
}

function expectNoDelete(doctor: string, folder: string) {
  expect(doctor).not.toContain('rm -r')
  expect(doctor).not.toContain('Remove-Item')
  expect(doctor).not.toContain(folderDeleteCommand(folder))
}

function installed() {
  const cwd = fixture()
  const source = localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  return { cwd, source }
}

// Reproduces #153 for a copied update. Sync drops the copied update record
// after printing restore advice, leaving an unrecorded staging folder whose
// previous folder still holds the old skill copy.
test('doctor gives manual restore advice for an unrecorded copied update staging folder holding previous', () => {
  const { cwd, source } = installed()
  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, ${previousStopHook})`,
  )

  const copied = join(directory('atlas-copied-'), 'copy')
  cpSync(cwd, copied, { recursive: true, verbatimSymlinks: true })
  writeFileSync(join(copied, 'review-check/SKILL.md'), instructions)
  const staging = onlyStaging(join(copied, '.agents/skills'))
  const previous = join(staging, 'previous')
  const copy = join(copied, '.agents/skills/review-check')
  const restore = folderMoveCommand(previous, copy)
  expect(existsSync(join(previous, 'SKILL.md'))).toBe(true)

  expect(run(copied, 'doctor').stdout).toContain(restore)

  const sync = run(copied, 'sync')
  expect(sync.code).toBe(0)
  expect(sync.stderr).toContain(restore)
  expect(readdirSync(join(copied, '.atlas/skill-transactions'))).toEqual([])
  expect(existsSync(join(previous, 'SKILL.md'))).toBe(true)

  const doctor = run(copied, 'doctor')
  expect(doctor.code).toBe(0)
  expect(doctor.stdout).toContain(`${left}\n${previousAdvice}`)

  expect(doctor.stdout).toContain(
    'The "previous" folder may hold only part of the copy.',
  )

  expect(doctor.stdout).toContain(
    `If "previous" holds the skill copy you want, move the entry at ${shownPath(copy)} aside, then move "previous" to ${shownPath(copy)}.`,
  )

  expect(doctor.stdout).not.toContain(restore)
  expectNoDelete(doctor.stdout, staging)
})

// Reproduces #153 for a copied removal. Sync drops the copied removal record
// and leaves the staging folder holding previous.
test('doctor prints no delete command for an unrecorded copied removal staging folder holding previous', () => {
  const { cwd } = installed()
  interruptRemoval(cwd, 'afterRemove')

  const copied = join(directory('atlas-copied-'), 'copy')
  cpSync(cwd, copied, { recursive: true, verbatimSymlinks: true })
  const staging = onlyStaging(join(copied, '.agents/skills'))
  expect(existsSync(join(staging, 'previous'))).toBe(true)

  const sync = run(copied, 'sync')
  expect(sync.code).toBe(0)
  expect(readdirSync(join(copied, '.atlas/skill-removals'))).toEqual([])
  expect(existsSync(join(staging, 'previous'))).toBe(true)

  const doctor = run(copied, 'doctor')
  expect(doctor.code).toBe(0)
  expect(doctor.stdout).toContain(`${left}\n${previousAdvice}`)
  expectNoDelete(doctor.stdout, staging)
})

// In a personal profile, previous holds the skill's source folder. An empty
// replacement at the recorded host path allows sync to drop the record.
// Putting the original host folder back then leaves an unrecorded staging
// folder for doctor to inspect.
test('doctor prints no delete command for an unrecorded personal staging folder whose previous holds a source folder', () => {
  const { cwd, home, scope, agents } = personalCopy()
  const staging = onlyStaging(agents)
  expect(existsSync(join(staging, 'previous/SKILL.md'))).toBe(true)

  const aside = join(home, 'agents-skills-aside')
  renameSync(agents, aside)
  mkdirSync(agents)

  const sync = run(cwd, 'sync', ...scope)
  expect(sync.code).toBe(0)
  expect(readdirSync(join(home, '.atlas/skill-removals'))).toEqual([])

  renameSync(agents, join(home, 'replacement-skills'))
  renameSync(aside, agents)
  expect(existsSync(join(staging, 'previous/SKILL.md'))).toBe(true)

  const doctor = run(cwd, 'doctor', ...scope)
  expect(doctor.code).toBe(0)
  expect(doctor.stdout).toContain(`${left}\n${previousAdvice}`)
  expectNoDelete(doctor.stdout, staging)
})

// An empty staging folder holds no skill copy, so doctor keeps its delete
// command.
test('doctor keeps the delete command for an empty unrecorded staging folder', () => {
  const { cwd } = installed()

  const empty = join(
    cwd,
    '.agents/skills',
    `${prefix}empty.11111111-1111-4111-8111-111111111111`,
  )

  mkdirSync(empty)

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(0)
  expect(doctor.stdout).toContain(folderDeleteCommand(empty))
  expect(doctor.stdout).not.toContain(previousAdvice)
})

test('doctor withholds the delete command for unrecorded staging folders with staged contents', () => {
  const { cwd } = installed()
  const base = join(cwd, '.agents/skills')

  const stagedOnly = join(
    base,
    `${prefix}staged.22222222-2222-4222-8222-222222222222`,
  )

  mkdirSync(join(stagedOnly, 'staged'), { recursive: true })
  writeFileSync(join(stagedOnly, 'staged/SKILL.md'), instructions)

  const emptyPrevious = join(
    base,
    `${prefix}empty-prev.33333333-3333-4333-8333-333333333333`,
  )

  mkdirSync(join(emptyPrevious, 'staged'), { recursive: true })
  writeFileSync(join(emptyPrevious, 'staged/SKILL.md'), instructions)
  mkdirSync(join(emptyPrevious, 'previous'))

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(0)
  expectNoDelete(doctor.stdout, stagedOnly)
  expectNoDelete(doctor.stdout, emptyPrevious)
  expect(doctor.stdout).toContain(previousAdvice)
})

test.each(['staged', 'previous'] as const)(
  'doctor and sync withhold delete advice for an unproven folder holding only %s',
  (layout) => {
    const { cwd } = installed()
    interruptRemoval(cwd, 'afterStaging')
    const staging = onlyStaging(join(cwd, '.agents/skills'))
    const child = join(staging, layout)
    const records = join(cwd, '.atlas/skill-removals')
    mkdirSync(child)

    if (layout === 'staged')
      writeFileSync(join(child, 'SKILL.md'), instructions)

    const doctor = run(cwd, 'doctor')
    expect(doctor.code).toBe(0)

    expect(doctor.stdout).toContain(
      'atlas sync drops this record and leaves this folder.',
    )

    expectNoDelete(doctor.stdout, staging)

    const preview = run(cwd, 'sync', '--dry-run')
    expect(preview.code).toBe(0)
    expect(preview.stderr).toContain('Would leave the folder')
    expectNoDelete(preview.stdout + preview.stderr, staging)
    expect(readdirSync(records)).toHaveLength(1)

    const sync = run(cwd, 'sync')
    expect(sync.code).toBe(0)
    expect(sync.stderr).toContain('Left the folder')
    expectNoDelete(sync.stdout + sync.stderr, staging)
    expect(readdirSync(records)).toEqual([])

    const nextDoctor = run(cwd, 'doctor')
    expect(nextDoctor.code).toBe(0)
    expect(nextDoctor.stdout).toContain(`${left}\n${previousAdvice}`)
    expectNoDelete(nextDoctor.stdout, staging)
    expect(readdirSync(staging)).toEqual([layout])

    if (layout === 'staged') {
      expect(readFileSync(join(child, 'SKILL.md'), 'utf8')).toBe(instructions)
    } else {
      expect(readdirSync(child)).toEqual([])
    }
  },
)

// On a case-sensitive disk, a previous folder renamed to Previous still holds
// a copy, so doctor withholds the delete command.
test.skipIf(ignoresCase)(
  'doctor prints no delete command for an unrecorded staging folder holding Previous on a case-sensitive disk',
  () => {
    const { cwd } = installed()

    const staging = join(
      cwd,
      '.agents/skills',
      `${prefix}case.55555555-5555-4555-8555-555555555555`,
    )

    mkdirSync(join(staging, 'Previous'), { recursive: true })
    writeFileSync(join(staging, 'Previous/SKILL.md'), instructions)

    const doctor = run(cwd, 'doctor')
    expect(doctor.code).toBe(0)
    expect(doctor.stdout).toContain(`${left}\n${previousAdvice}`)
    expectNoDelete(doctor.stdout, staging)
  },
)

// A link named previous is not an empty previous directory, so doctor prints
// no delete command.
test('doctor prints no delete command when previous is a link to another folder', () => {
  const { cwd } = installed()
  const elsewhere = join(cwd, 'elsewhere')
  mkdirSync(elsewhere)
  writeFileSync(join(elsewhere, 'SKILL.md'), instructions)

  const staging = join(
    cwd,
    '.agents/skills',
    `${prefix}linked.66666666-6666-4666-8666-666666666666`,
  )

  mkdirSync(staging)
  symlinkSync(elsewhere, join(staging, 'previous'), 'dir')

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(0)
  expect(doctor.stdout).toContain(`${left}\n${previousAdvice}`)
  expectNoDelete(doctor.stdout, staging)
})

// A staging folder that Atlas can list but cannot search, or whose previous
// folder Atlas cannot list, prevents confirming it is empty.
test.skipIf(skipChmod)(
  'doctor prints no delete command when it cannot read previous inside an unrecorded staging folder',
  () => {
    const { cwd } = installed()
    const base = join(cwd, '.agents/skills')

    const unsearchable = join(
      base,
      `${prefix}unsearchable.44444444-4444-4444-8444-444444444444`,
    )

    mkdirSync(join(unsearchable, 'previous'), { recursive: true })
    writeFileSync(join(unsearchable, 'previous/SKILL.md'), instructions)
    chmodSync(unsearchable, 0o400)

    const unreadablePrevious = join(
      base,
      `${prefix}unreadable-prev.77777777-7777-4777-8777-777777777777`,
    )

    mkdirSync(join(unreadablePrevious, 'previous'), { recursive: true })
    chmodSync(join(unreadablePrevious, 'previous'), 0o000)

    try {
      const doctor = run(cwd, 'doctor')
      expect(doctor.code).toBe(0)

      expect(doctor.stdout).toContain(
        'Atlas cannot read what it holds, so Atlas gives no command that deletes it.',
      )

      expectNoDelete(doctor.stdout, unsearchable)
      expectNoDelete(doctor.stdout, unreadablePrevious)
    } finally {
      chmodSync(unsearchable, 0o700)
      chmodSync(join(unreadablePrevious, 'previous'), 0o700)
    }
  },
)

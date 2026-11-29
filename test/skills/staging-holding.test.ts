import { basename, join } from 'node:path'
import {
  cpSync,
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
  folderDeleteCommand,
  folderMoveCommand,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test, directory } = homesSupport

const { fixture, homeFixture, localSkill, run, interrupt, instructions } =
  skillsSupport

const holdingTarget =
  "A record's staging path links to a folder inside this folder. The record may need that folder as its staging folder. Atlas prints no command to delete this folder."

const left =
  'Skill staging directory is left from an interrupted run. Confirm no Atlas process is running.'

const stagings = (base: string): string[] =>
  readdirSync(base).filter((name) => name.startsWith('.atlas-staging-'))

// Two interrupted updates of the Codex copy. The first stopped after it
// staged a file. The second stopped after it moved the old copy into
// previous, and its staging folder was then replaced with a copy of itself,
// so sync drops its record. The user then moved the first update's staging
// folder into the second one's and linked the recorded path to it there.
test('doctor keeps the restore command for a copied staging folder that holds a linked staging folder', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  writeFileSync(join(source, 'notes.md'), 'Notes.\n')
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')
  const base = join(cwd, '.agents/skills')
  const records = join(cwd, '.atlas/skill-transactions')

  interrupt(
    cwd,
    'installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { afterStagedFile: () => process.exit(75) })',
  )

  const [first] = stagings(base)
  expect(first).toBeDefined()

  // Set the first record aside so the second update does not recover it.
  const aside = directory('atlas-records-')
  const [record] = readdirSync(records)
  expect(record).toBeDefined()
  renameSync(join(records, record!), join(aside, record!))

  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, {
      exchange: () => false,
      rename(from, to) {
        require("node:fs").renameSync(from, to);
        process.exit(75);
      },
    })`,
  )

  renameSync(join(aside, record!), join(records, record!))
  const second = stagings(base).find((name) => name !== first)
  expect(second).toBeDefined()

  const staging = join(base, second!)
  const previous = join(staging, 'previous')
  expect(existsSync(join(previous, 'notes.md'))).toBe(true)
  cpSync(staging, `${staging}-copy`, { recursive: true })
  rmSync(staging, { recursive: true })
  renameSync(`${staging}-copy`, staging)

  const linked = join(base, first!)
  const held = join(staging, first!)
  renameSync(linked, held)
  symlinkSync(held, linked, 'dir')

  const copy = join(base, 'review-check')
  const doctor = run(cwd, 'doctor').stdout

  // Moving previous out leaves the held staging folder in place, so the
  // restore command stays and only the delete command goes.
  expect(doctor).toContain(
    `atlas sync drops the record and leaves this folder.\nIts "previous" folder holds the skill copy that was at ${shownPath(copy)} before the interrupted install.\nMove any folder at ${shownPath(copy)} aside first. To restore the copy, run:\n  ${folderMoveCommand(previous, copy)}\n${holdingTarget}`,
  )

  expect(doctor).not.toContain(folderDeleteCommand(staging))
  expect(doctor).not.toContain(folderDeleteCommand(held))
})

// A personal Claude update stopped after it staged a file. The user then
// moved ~/.claude/skills into a staging-named folder in ~/.agents/skills and
// linked ~/.claude/skills to it. The journal's staging path now leads
// through that link into the scanned folder, so deleting the scanned folder
// would delete both the host skill folder and the staging folder.
test('doctor gives no delete command for a folder that a link above a staging path leads into', () => {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  const source = localSkill(cwd)
  expect(run(cwd, 'init', ...scope).code).toBe(0)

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

  const claude = join(home, '.claude/skills')
  const [stage] = stagings(claude)
  expect(stage).toBeDefined()

  const holding = join(home, '.agents/skills/.atlas-staging-holding')
  mkdirSync(join(home, '.agents/skills'), { recursive: true })
  renameSync(claude, holding)
  symlinkSync(holding, claude, 'dir')

  const doctor = run(cwd, 'doctor', ...scope).stdout
  expect(doctor).toContain(`${left}\n${holdingTarget}`)
  expect(doctor).not.toContain(folderDeleteCommand(holding))
  expect(doctor).not.toContain(folderDeleteCommand(join(holding, stage!)))
  expect(existsSync(join(holding, basename(stage!)))).toBe(true)
})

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
  shellArgument,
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
// so sync drops its record.
function copiedOverStaged() {
  const cwd = fixture()
  const source = localSkill(cwd)
  writeFileSync(join(source, 'notes.md'), 'Notes.\n')
  mkdirSync(join(source, 'refs'))
  writeFileSync(join(source, 'refs/guide.md'), 'Guide.\n')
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

  return {
    cwd,
    staging,
    previous,
    linked: join(base, first!),
    copy: join(base, 'review-check'),
  }
}

// The user moved the first update's staging folder into the second one's
// and linked the recorded path to it there.
test('doctor keeps the restore command for a copied staging folder that holds a linked staging folder', () => {
  const { cwd, staging, previous, linked, copy } = copiedOverStaged()
  const held = join(staging, basename(linked))
  renameSync(linked, held)
  symlinkSync(held, linked, 'dir')

  const doctor = run(cwd, 'doctor').stdout

  // Moving previous out leaves the held staging folder in place, so the
  // restore command stays and only the delete command goes.
  expect(doctor).toContain(
    `atlas sync drops this record and leaves this folder. atlas sync changes no skill while a selected skill fails to load or to plan its install.\nIts "previous" folder holds the skill copy that was at ${shownPath(copy)} before the interrupted install.\nMove any folder at ${shownPath(copy)} aside first. To restore the copy, run:\n  ${folderMoveCommand(previous, copy)}\nIf the skill is no longer selected, run atlas skill add again with the original source and options after restoring it to clear the unselected copy warning in doctor.\nBefore re-adding an edited copy, move it outside the host skill folders and keep it as a backup. To install those edits, apply them to the skill source before you run the command. If you cannot change the source, keep the backup.\n${holdingTarget}`,
  )

  expect(doctor).not.toContain(folderDeleteCommand(staging))
  expect(doctor).not.toContain(folderDeleteCommand(held))
})

// The user moved the first update's staging folder aside and linked its
// recorded path to the previous folder of the copied staging folder, or to
// the refs folder that the recorded copy holds there. Moving previous back
// would move that folder too, so doctor gives no restore command either.
const inPrevious: [string, (previous: string) => string][] = [
  ['to its previous folder', (previous) => previous],
  ['into its previous folder', (previous) => join(previous, 'refs')],
]

for (const [name, place] of inPrevious)
  test(`doctor gives only the holding line for a copied staging folder whose staging link leads ${name}`, () => {
    const { cwd, staging, previous, linked, copy } = copiedOverStaged()
    const held = place(previous)
    expect(existsSync(held)).toBe(true)
    renameSync(linked, join(directory('atlas-moved-'), 'staging'))
    symlinkSync(held, linked, 'dir')

    const doctor = run(cwd, 'doctor').stdout

    expect(doctor).toContain(
      `atlas sync drops this record and leaves this folder. atlas sync changes no skill while a selected skill fails to load or to plan its install.\n${holdingTarget}`,
    )

    expect(doctor).not.toContain(folderMoveCommand(previous, copy))
    expect(doctor).not.toContain(folderDeleteCommand(staging))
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

// A personal Claude update stopped after it staged a file while
// ~/.claude/skills linked to ~/shared-skills, so its journal records a
// staging folder there. That folder was then replaced with a copy of itself,
// so sync drops the record, and the link removed, so doctor scans no folder
// that reaches it.
function unscannedStaging() {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  const source = localSkill(cwd)
  const shared = join(home, 'shared-skills')
  const claude = join(home, '.claude/skills')
  mkdirSync(shared)
  mkdirSync(join(home, '.claude'), { recursive: true })
  symlinkSync(shared, claude, 'dir')
  expect(run(cwd, 'init', ...scope).code).toBe(0)

  const add = (host: string) =>
    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', host, ...scope).code,
    ).toBe(0)

  const edit = (text: string) =>
    writeFileSync(join(source, 'SKILL.md'), `${instructions}\n${text}\n`)

  const update = (host: string) =>
    interrupt(
      cwd,
      `installSkillLines(process.cwd(), "./review-check", { scope: "user", home: ${JSON.stringify(home)}, hosts: ["${host}"] }, undefined, { afterStagedFile: () => process.exit(75) })`,
      home,
    )

  add('claude')
  edit('Updated.')
  update('claude')
  const [first] = stagings(shared)
  expect(first).toBeDefined()

  const staging = join(shared, first!)
  cpSync(staging, `${staging}-copy`, { recursive: true })
  rmSync(staging, { recursive: true })
  renameSync(`${staging}-copy`, staging)
  rmSync(claude)
  mkdirSync(claude)

  return { cwd, home, scope, shared, staging, add, edit, update }
}

// A Codex update then stopped the same way, and the user moved its staging
// folder into the Claude one and linked the recorded path to it there.
test('doctor gives no delete command for an unscanned staging folder that holds a linked staging folder', () => {
  const { cwd, home, scope, staging, add, edit, update } = unscannedStaging()

  // Set the Claude record aside so the Codex commands do not drop it.
  const records = join(home, '.atlas/skill-transactions')
  const aside = directory('atlas-records-')
  const [record] = readdirSync(records)
  expect(record).toBeDefined()
  renameSync(join(records, record!), join(aside, record!))
  add('codex')
  edit('Updated again.')
  update('codex')
  renameSync(join(aside, record!), join(records, record!))

  const agents = join(home, '.agents/skills')
  const [second] = stagings(agents)
  expect(second).toBeDefined()
  const linked = join(agents, second!)
  const held = join(staging, second!)
  renameSync(linked, held)
  symlinkSync(held, linked, 'dir')

  const doctor = run(cwd, 'doctor', ...scope).stdout

  expect(doctor).toContain(
    `atlas sync --scope user --home ${shellArgument(home)} drops this record and leaves this folder. atlas sync changes no skill while a selected skill fails to load or to plan its install.\n${holdingTarget}`,
  )

  expect(doctor).not.toContain(folderDeleteCommand(staging))
  expect(existsSync(join(held, 'staged'))).toBe(true)
})

// The user then moved ~/shared-skills and linked it to its new place. The
// record's own staging path now leads through that link, so doctor gives
// sync's advice for such a path and never says that a staging path links to
// the folder.
test('doctor gives sync advice for an unscanned staging folder whose own path leads through a link', () => {
  const { cwd, home, scope, shared, staging } = unscannedStaging()
  const moved = join(home, 'moved-skills')
  renameSync(shared, moved)
  symlinkSync(moved, shared, 'dir')

  const doctor = run(cwd, 'doctor', ...scope).stdout

  expect(doctor).toContain(
    `atlas sync --scope user --home ${shellArgument(home)} drops this record and leaves this folder. atlas sync changes no skill while a selected skill fails to load or to plan its install.\nIts path leads through a link, so Atlas gives no command that deletes it.`,
  )

  expect(doctor).not.toContain("A record's staging path links to")
  expect(doctor).not.toContain(folderDeleteCommand(staging))

  expect(doctor).not.toContain(
    folderDeleteCommand(join(moved, basename(staging))),
  )
})

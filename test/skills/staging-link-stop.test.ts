import { basename, join } from 'node:path'
import {
  mkdirSync,
  readdirSync,
  renameSync,
  writeFileSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  folderDeleteCommand,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, homeFixture, localSkill, run, interrupt, instructions } =
  skillsSupport

const target =
  "A record's staging path links to this folder. The record may need it as its staging folder. Atlas prints no command to delete this folder."

const holdingTarget =
  "A record's staging path links to a folder inside this folder. The record may need that folder as its staging folder. Atlas prints no command to delete this folder."

// An update stopped after it recorded its staging folder and staged a file.
// The user then moved that staging folder to another scanned host folder
// and put a link to it at the recorded staging path.
function linkedStaging(layout: 'personal' | 'project') {
  const cwd = fixture()
  const home = layout === 'personal' ? homeFixture() : cwd
  const scope = layout === 'personal' ? ['--scope', 'user', '--home', home] : []
  const host = layout === 'personal' ? 'claude' : 'codex'
  const source = localSkill(cwd)
  expect(run(cwd, 'init', ...scope).code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', host, ...scope).code,
  ).toBe(0)

  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

  const options =
    layout === 'personal'
      ? `{ scope: "user", home: ${JSON.stringify(home)}, hosts: ["claude"] }`
      : '{ scope: "project", hosts: ["codex"] }'

  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./review-check", ${options}, undefined, { afterStagedFile: () => process.exit(75) })`,
    home,
  )

  const [from, to] =
    layout === 'personal'
      ? ['.claude/skills', '.agents/skills']
      : ['.agents/skills', '.claude/skills']

  const base = join(home, from)

  const [stage] = readdirSync(base).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )

  expect(stage).toBeDefined()
  const staging = join(base, stage!)
  const moved = join(home, to, stage!)
  mkdirSync(join(home, to), { recursive: true })
  renameSync(staging, moved)
  symlinkSync(moved, staging, 'dir')

  return { cwd, home, scope, staging, moved }
}

// Sync checks the staging route before recovery and stops on the link.
// Doctor makes the same check and prints that message. It gives no delete
// command for the moved staging folder, which the journal still needs.
test.each(['personal', 'project'] as const)(
  'doctor gives the message that stops sync for a linked staging folder in the %s layout',
  (layout) => {
    const { cwd, home, scope, staging, moved } = linkedStaging(layout)
    const file = join(staging, 'staged/SKILL.md')

    const stop =
      layout === 'personal'
        ? `Skill resource ${shownPath(file)} resolves to ${shownPath(join(moved, 'staged/SKILL.md'))} instead of ${shownPath(file)}. Replace the link before running Atlas.`
        : `Project destination ${shownPath(file)} uses symlink ${shownPath(staging)}. Replace the link before running Atlas.`

    const sync = run(cwd, 'sync', ...scope)
    expect(sync.code).toBe(1)
    expect(sync.stderr).toContain(stop)

    const doctor = run(cwd, 'doctor', ...scope).stdout
    expect(doctor).toContain(`Recorded skill install stops atlas sync. ${stop}`)

    expect(doctor).toContain(
      `Skill staging directory is left from an interrupted run. Confirm no Atlas process is running.\n${target}`,
    )

    expect(doctor).not.toContain(folderDeleteCommand(moved))
    expect(doctor).not.toContain('Would clean recorded skill staging')

    // The step the message names: put the folder back in place of the link.
    renameSync(staging, join(home, 'link-aside'))
    renameSync(moved, staging)

    const recovered = run(cwd, 'sync', ...scope)
    expect(recovered.stderr).toBe('')
    expect(recovered.code).toBe(0)
    expect(readdirSync(join(home, '.atlas/skill-transactions'))).toEqual([])
  },
)

// The user moved the staging folder into a staging-named folder that doctor
// scans and linked the recorded staging path to it there. Deleting the
// scanned folder would delete the staging folder the journal needs, so
// doctor gives no delete command for it.
test('doctor gives no delete command for a folder that holds a linked staging folder', () => {
  const { cwd, home, scope, staging, moved } = linkedStaging('personal')
  const holding = join(home, '.claude/skills/.atlas-staging-holding')
  const held = join(holding, basename(staging))
  mkdirSync(holding)
  unlinkSync(staging)
  renameSync(moved, held)
  symlinkSync(held, staging, 'dir')

  const doctor = run(cwd, 'doctor', ...scope).stdout

  expect(doctor).toContain(
    `Skill staging directory is left from an interrupted run. Confirm no Atlas process is running.\n${holdingTarget}`,
  )

  expect(doctor).not.toContain(folderDeleteCommand(holding))
  expect(doctor).not.toContain(folderDeleteCommand(held))
})

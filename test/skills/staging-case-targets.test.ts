import { dirname, join } from 'node:path'
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { pathValue } from '../../src/files/index.ts'
import {
  hostFolders,
  leftoverStaging,
} from '../../src/skills/retirement/index.ts'
import { type JournalStaging } from '../../src/skills/journal-diagnostics.ts'
import { type Diagnostic } from '../../src/project/index.ts'
import {
  folderDeleteCommand,
  homesSupport,
  skillsSupport,
} from '../support/index.ts'

const { test, directory } = homesSupport

const { fixture, localSkill, run, interrupt, instructions } = skillsSupport

const holdingTarget =
  "A record's staging path links to a folder inside this folder. The record may need that folder as its staging folder. Atlas prints no command to delete this folder."

// The folder that the user moved a recorded staging folder into. The folder
// that holds it has no entry with a letter in its name, so Atlas finds no
// probe for the disk's case rule there.
const moved = '.atlas-staging-Backup/2024/7'

// An update of review-check for Codex stopped after it moved the only copy
// into its staging folder's previous folder. The user then moved that
// staging folder into another staging-named folder and linked the recorded
// path to it there. Doctor reads the disk's case rule itself.
test('doctor gives no delete command for a folder that holds a linked staging folder on the same disk', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, {
      exchange: () => false,
      rename(from, to) {
        require("node:fs").renameSync(from, to);
        if (require("node:path").basename(to) === "previous") process.exit(75);
      },
    })`,
  )

  const records = join(cwd, '.atlas/skill-transactions')
  const [record] = readdirSync(records)
  expect(record).toBeDefined()
  const { staging } = JSON.parse(readFileSync(join(records, record!), 'utf8'))
  const recorded = join(cwd, staging)
  const base = join(cwd, '.agents/skills')
  const target = join(base, moved)
  mkdirSync(dirname(target), { recursive: true })
  renameSync(recorded, target)
  symlinkSync(target, recorded, 'dir')

  const doctor = run(cwd, 'doctor').stdout
  const holding = join(base, '.atlas-staging-Backup')

  expect(doctor).toContain(holdingTarget)
  expect(doctor).not.toContain(folderDeleteCommand(holding))
  expect(doctor).not.toContain(folderDeleteCommand(target))
})

// The case rule folds the scanned folder's path but not the path that the
// recorded staging path links to. A folder that holds that path by exact
// comparison still gets no delete command.
test('doctor withholds the delete command when case rules differ between the two paths', () => {
  const root = pathValue(directory('atlas-staging-targets-'))
  const base = join(root.resolved, '.agents/skills')
  const target = join(base, moved)
  mkdirSync(target, { recursive: true })
  writeFileSync(join(target, 'notes.md'), 'Notes.\n')
  const id = '0a1b2c3d-0000-4000-8000-000000000001'
  const stage = `.atlas-staging-review-check.${id}`
  symlinkSync(target, join(base, stage), 'dir')

  const journal: JournalStaging = {
    kind: 'install',
    action: 'recover',
    destination: join(base, 'review-check'),
    transaction: {
      name: 'review-check',
      route: {
        requested: '.agents/skills/review-check',
        destination: '.agents/skills/review-check',
      },
      staging: `.agents/skills/${stage}`,
      backup: `.agents/skills/${stage}/previous`,
      identity: 'recorded',
    },
  }

  const lines = leftoverStaging({
    root,
    scope: 'project',
    bases: [join(root.written, '.agents/skills')],
    folders: hostFolders(root, 'project'),
    journals: new Map([[join(base, stage), journal]]),
    unreadable: new Map(),
    stopped: new Set(),
    label: (file) => file,
    pathCase: (folder) => (folder === dirname(target) ? 'sensitive' : 'kept'),
  })

  const holding = lines
    .filter(({ file }) => file.endsWith('.atlas-staging-Backup'))
    .map(({ message }) => messageText(message))

  expect(holding).toHaveLength(1)
  expect(holding[0]).toContain(holdingTarget)
  expect(holding[0]).not.toContain('rm -r')
  expect(holding[0]).not.toContain('Remove-Item')
})

// A diagnostic message as the text that doctor prints.
function messageText(message: Diagnostic['message']): string {
  return [message]
    .flat()
    .map((part) =>
      typeof part === 'string' ? part : 'text' in part ? part.text : '',
    )
    .join('')
}

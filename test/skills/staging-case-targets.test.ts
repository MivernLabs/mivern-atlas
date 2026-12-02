import { dirname, join } from 'node:path'
import {
  chmodSync,
  existsSync,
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
import { type JournalStaging } from '../../src/skills/journal-records.ts'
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
    record: join(root.resolved, '.atlas/skill-transactions', `${id}.json`),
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
    records: new Map([[id, journal]]),
    unreadable: new Map(),
    syncStops: false,
    flags: '',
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

// Whether the disk that holds the test folders finds a file under a name in
// another case.
function ignoresCase() {
  const folder = directory('atlas-staging-targets-')
  writeFileSync(join(folder, 'probe'), '')

  return existsSync(join(folder, 'PROBE'))
}

// Root reads every folder, and Windows ignores mode bits.
const skipPermissions = process.getuid?.() === 0 || process.platform === 'win32'

// A journal names a staging path in a folder whose entries Atlas may not
// read, so that folder's rule stays unknown. Another journal's staging path
// links to a folder that the disk spells .claude/Skills and doctor scans as
// .claude/skills. Each folder has its own rule, so the unknown rule of the
// first folder does not stop doctor from matching the link's target.
test.skipIf(!ignoresCase() || skipPermissions)(
  'doctor reads the case rule of each folder that holds a staging path',
  () => {
    const root = pathValue(directory('atlas-staging-targets-'))
    const locked = join(root.resolved, 'locked')
    mkdirSync(locked)
    writeFileSync(join(locked, 'Notes.md'), 'Notes.\n')
    const base = join(root.resolved, '.agents/skills')
    mkdirSync(base, { recursive: true })
    const id = '0a1b2c3d-0000-4000-8000-000000000002'
    const stage = `.atlas-staging-review-check.${id}`
    const target = join(root.resolved, '.claude/Skills', stage)
    mkdirSync(target, { recursive: true })
    symlinkSync(target, join(base, stage), 'dir')

    const journal = (folder: string): JournalStaging => ({
      record: join(root.resolved, '.atlas/skill-transactions', `${id}.json`),
      kind: 'install',
      action: 'recover',
      destination: join(root.resolved, folder, 'review-check'),
      transaction: {
        name: 'review-check',
        route: {
          requested: `${folder}/review-check`,
          destination: `${folder}/review-check`,
        },
        staging: `${folder}/${stage}`,
        backup: `${folder}/${stage}/previous`,
        identity: 'recorded',
      },
    })

    chmodSync(locked, 0o444)

    try {
      const lines = leftoverStaging({
        root,
        scope: 'project',
        bases: [
          join(root.written, '.agents/skills'),
          join(root.written, '.claude/skills'),
        ],
        folders: hostFolders(root, 'project'),
        journals: new Map([
          [join(locked, stage), journal('locked')],
          [join(base, stage), journal('.agents/skills')],
        ]),
        records: new Map([[id, journal('.agents/skills')]]),
        unreadable: new Map(),
        syncStops: false,
        flags: '',
        label: (file) => file,
      }).map(({ message }) => messageText(message))

      expect(lines).toHaveLength(1)

      expect(lines[0]).toContain(
        "A record's staging path links to this folder.",
      )

      expect(lines[0]).not.toContain('rm -r')
    } finally {
      chmodSync(locked, 0o755)
    }
  },
)

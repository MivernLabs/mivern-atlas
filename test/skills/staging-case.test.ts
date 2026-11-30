import { join, dirname, basename } from 'node:path'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  folderDeleteCommand,
  homesSupport,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, homeFixture, localSkill, run, interrupt, instructions } =
  skillsSupport

// Whether this disk finds a file under a name in another case.
function caseInsensitiveDisk() {
  const folder = fixture()
  writeFileSync(join(folder, 'probe'), '')

  return existsSync(join(folder, 'PROBE'))
}

// The path with the case of its last name swapped.
function swapped(path: string) {
  const name = [...basename(path)]
    .map((letter) =>
      letter === letter.toLowerCase()
        ? letter.toUpperCase()
        : letter.toLowerCase(),
    )
    .join('')

  return join(dirname(path), name)
}

type Layout = {
  personal: boolean
  // Runs before skill add, such as to create a host folder in another case.
  before?: (home: string) => void
  // Runs after the interrupted update, such as a rename in case.
  after?: (home: string) => void
  // The spellings of the home or project at the update and at later commands.
  installed?: (home: string) => string
  later?: (home: string) => string
  // The install hook that stops the update, afterStagedFile by default.
  hook?: string
}

// Starts an update that stops at the layout's hook, applies the layout's
// changes and returns the paths the later commands use.
function interrupted(layout: Layout) {
  const cwd = fixture()
  const home = layout.personal ? homeFixture() : cwd
  const source = localSkill(cwd)
  const installed = layout.installed?.(home) ?? home
  const host = layout.personal ? 'claude' : 'codex'

  const scope = (path: string) =>
    layout.personal ? ['--scope', 'user', '--home', path] : []

  const at = layout.personal ? cwd : installed
  expect(run(at, 'init', ...scope(installed)).code).toBe(0)
  layout.before?.(home)

  expect(
    run(
      at,
      'skill',
      'add',
      './review-check',
      '--host',
      host,
      ...scope(installed),
    ).code,
  ).toBe(0)

  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

  const options = layout.personal
    ? `{ scope: "user", home: ${JSON.stringify(installed)}, hosts: ["claude"] }`
    : '{ scope: "project", hosts: ["codex"] }'

  interrupt(
    at,
    `installSkillLines(process.cwd(), "./review-check", ${options}, undefined, { ${layout.hook ?? 'afterStagedFile'}: () => process.exit(75) })`,
    home,
  )

  layout.after?.(home)
  const later = layout.later?.(home) ?? home

  return {
    home,
    cwd: layout.personal ? cwd : later,
    scope: scope(later),
  }
}

// Doctor names the staging folder as the journal's in each layout and never
// as a leftover with a delete command.
function expectJournalStaging(cwd: string, scope: string[]) {
  const doctor = run(cwd, 'doctor', ...scope).stdout

  expect(doctor).toMatch(
    /Skill staging directory belongs to a recorded (transaction|install)/,
  )

  expect(doctor).not.toContain('left from an interrupted run')
  expect(doctor).not.toContain('rm -r')
  expect(doctor).not.toContain('Remove-Item')
}

const ignoresCase = caseInsensitiveDisk()

// Journals record the physical staging path. On macOS that path takes the
// disk's spelling, and on Windows it keeps the spelling Atlas gave, so the
// journal and doctor's scan can spell a folder in different cases. Each
// layout here spells the home, the project or a host folder in another case
// at some point. Sync then recovers the update.
const recovered: [string, Layout][] = [
  [
    'a personal Claude folder spelled .Claude/Skills on the disk',
    {
      personal: true,
      before: (home) =>
        mkdirSync(join(home, '.Claude/Skills'), { recursive: true }),
    },
  ],
  [
    'a home spelled in another case at the update',
    { personal: true, installed: swapped },
  ],
  [
    'a home spelled in another case after the update',
    { personal: true, later: swapped },
  ],
  [
    'a project host folder renamed in case after the update',
    {
      personal: false,
      after: (home) => {
        renameSync(join(home, '.agents/skills'), join(home, '.agents/Skills'))
        renameSync(join(home, '.agents'), join(home, '.Agents'))
      },
    },
  ],
  [
    'a project spelled in another case after the update',
    { personal: false, later: swapped },
  ],
]

for (const [name, layout] of recovered)
  test.skipIf(!ignoresCase)(
    `doctor and sync match the journal staging path for ${name}`,
    () => {
      const { home, cwd, scope } = interrupted(layout)
      expectJournalStaging(cwd, scope)

      const sync = run(cwd, 'sync', ...scope)
      expect(sync.stderr).toBe('')
      expect(sync.code).toBe(0)
      expect(readdirSync(join(home, '.atlas/skill-transactions'))).toEqual([])
    },
  )

// A personal host folder renamed in case after the update. Doctor names the
// staging folder as the journal's. This test does not cover what sync does.
const renamed: [string, Layout][] = [
  [
    'renamed from .claude/skills to .claude/SKILLS',
    {
      personal: true,
      after: (home) =>
        renameSync(join(home, '.claude/skills'), join(home, '.claude/SKILLS')),
    },
  ],
  [
    'renamed from .claude/Skills to .claude/skills',
    {
      personal: true,
      before: (home) =>
        mkdirSync(join(home, '.claude/Skills'), { recursive: true }),
      after: (home) =>
        renameSync(join(home, '.claude/Skills'), join(home, '.claude/skills')),
    },
  ],
]

for (const [name, layout] of renamed)
  test.skipIf(!ignoresCase)(
    `doctor matches the journal staging path for a personal host folder ${name}`,
    () => {
      const { cwd, scope } = interrupted(layout)
      expectJournalStaging(cwd, scope)
    },
  )

// An update that stopped before it recorded its staging folder's identity,
// with a file added to that folder and the folder renamed only in letter
// case. Sync drops the record. No link lies along the recorded staging path,
// so doctor gives the delete command that sync prints and never says that a
// record's staging path links to the folder.
test.skipIf(!ignoresCase)(
  'doctor and sync give the delete command for a staging folder renamed only in case',
  () => {
    const prefix = '.atlas-staging-'
    let renamed = ''

    const { cwd, scope } = interrupted({
      personal: false,
      hook: 'afterStaging',
      after: (home) => {
        const base = join(home, '.agents/skills')

        const [name] = readdirSync(base).filter((entry) =>
          entry.startsWith(prefix),
        )

        expect(name).toBeDefined()
        writeFileSync(join(base, name!, 'notes.md'), 'Notes.\n')
        renamed = join(base, prefix + name!.slice(prefix.length).toUpperCase())
        renameSync(join(base, name!), renamed)
      },
    })

    const command = folderDeleteCommand(renamed)
    const doctor = run(cwd, 'doctor', ...scope).stdout
    expect(doctor).toContain(command)
    expect(doctor).not.toContain("A record's staging path links to")

    // Sync on Windows spells the command in the record's letter case, not
    // the disk's, and Windows reads either spelling as the same folder.
    const sync = run(cwd, 'sync', ...scope)
    const output = sync.stdout + sync.stderr

    if (process.platform === 'win32') {
      expect(output.toLowerCase()).toContain(command.toLowerCase())
    } else {
      expect(output).toContain(command)
    }
  },
)

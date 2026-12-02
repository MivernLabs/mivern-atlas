import { join } from 'node:path'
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
  skillsSupport,
} from '../support/index.ts'

const { test, directory } = homesSupport

const { fixture, homeFixture, localSkill, run, interrupt, instructions } =
  skillsSupport

const stagings = (base: string): string[] =>
  readdirSync(base).filter((name) => name.startsWith('.atlas-staging-'))

type Layout = {
  // Links ~/.claude/skills to ~/shared-skills before the Claude update and
  // replaces the link with a folder after it.
  sharedClaude: boolean
}

// A personal Claude update stopped before it recorded its staging folder. A
// Codex update then stopped after it moved the old copy into previous, and
// its staging folder was replaced with a copy of itself, so sync drops both
// records. Returns the paths that the later commands and checks use.
function interrupted(layout: Layout) {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  const source = localSkill(cwd)
  writeFileSync(join(source, 'notes.md'), 'Notes.\n')
  const shared = join(home, 'shared-skills')
  const claude = join(home, '.claude/skills')
  mkdirSync(join(home, '.claude'), { recursive: true })

  if (layout.sharedClaude) {
    mkdirSync(shared)
    symlinkSync(shared, claude, 'dir')
  }

  expect(run(cwd, 'init', ...scope).code).toBe(0)

  const add = (host: string) =>
    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', host, ...scope).code,
    ).toBe(0)

  const edit = (text: string) =>
    writeFileSync(join(source, 'SKILL.md'), `${instructions}\n${text}\n`)

  const update = (host: string, hooks: string) =>
    interrupt(
      cwd,
      `installSkillLines(process.cwd(), "./review-check", { scope: "user", home: ${JSON.stringify(home)}, hosts: ["${host}"] }, undefined, ${hooks})`,
      home,
    )

  add('claude')
  edit('Updated.')
  update('claude', '{ afterStaging: () => process.exit(75) }')
  const [first] = stagings(layout.sharedClaude ? shared : claude)
  expect(first).toBeDefined()

  if (layout.sharedClaude) {
    rmSync(claude)
    mkdirSync(claude)
  }

  // Set the Claude record aside so the Codex commands do not drop it.
  const records = join(home, '.atlas/skill-transactions')
  const aside = directory('atlas-records-')
  const [record] = readdirSync(records)
  expect(record).toBeDefined()
  renameSync(join(records, record!), join(aside, record!))
  add('codex')
  edit('Updated again.')

  update(
    'codex',
    `{
      exchange: () => false,
      rename(from, to) {
        require("node:fs").renameSync(from, to);
        process.exit(75);
      },
    }`,
  )

  renameSync(join(aside, record!), join(records, record!))
  const agents = join(home, '.agents/skills')
  const [second] = stagings(agents)
  expect(second).toBeDefined()

  const staging = join(agents, second!)
  const previous = join(staging, 'previous')
  expect(existsSync(join(previous, 'notes.md'))).toBe(true)
  cpSync(staging, `${staging}-copy`, { recursive: true })
  rmSync(staging, { recursive: true })
  renameSync(`${staging}-copy`, staging)

  return { cwd, home, scope, shared, claude, first: first!, agents, staging }
}

// Doctor gives the copied staging folder the restore command
// that sync prints, and never says that a staging path links to a folder
// inside it.
function expectSyncCommands(setup: ReturnType<typeof interrupted>): void {
  const { cwd, scope, agents, staging } = setup
  const previous = join(staging, 'previous')
  const restore = folderMoveCommand(previous, join(agents, 'review-check'))
  const deletion = folderDeleteCommand(staging)
  const doctor = run(cwd, 'doctor', ...scope).stdout
  expect(doctor).toContain(restore)
  expect(doctor).not.toContain(deletion)
  expect(doctor).not.toContain("A record's staging path links to")

  const sync = run(cwd, 'sync', ...scope)
  expect(sync.stdout + sync.stderr).toContain(restore)
  expect(sync.stdout + sync.stderr).not.toContain(deletion)
}

// The Claude update ran while ~/.claude/skills linked to ~/shared-skills, so
// its record names a staging path there. The user then moved
// ~/shared-skills and linked it to the copied staging folder's previous
// folder, where the Claude staging entry does not exist. That staging path
// names no folder.
test('doctor keeps the sync restore command for a folder that a staging path links to without its entry', () => {
  const setup = interrupted({ sharedClaude: true })
  const { home, shared, first, staging } = setup
  const previous = join(staging, 'previous')
  renameSync(shared, join(home, 'moved-skills'))
  symlinkSync(previous, shared, 'dir')
  expect(existsSync(join(shared, first))).toBe(false)
  expectSyncCommands(setup)
})

// The user replaced the Claude staging folder with a link to a file in the
// copied staging folder's previous folder. A staging path that leads to a
// file names no folder that the record could need.
test('doctor keeps the sync restore command for a folder that holds a file a staging path links to', () => {
  const setup = interrupted({ sharedClaude: false })
  const { claude, first, staging } = setup
  const link = join(claude, first)
  rmSync(link, { recursive: true })
  symlinkSync(join(staging, 'previous/notes.md'), link, 'file')
  expectSyncCommands(setup)
})

import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  folderDeleteCommand,
  homesSupport,
  linkDeleteCommand,
  shellArgument,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport
const { fixture, homeFixture, localSkill, run, interrupt } = skillsSupport

// The doctor line for the linked staging folder, with the scope options of
// the layout.
function reason(layout: 'personal' | 'project', home: string) {
  const sync =
    layout === 'personal'
      ? `atlas sync --scope user --home ${shellArgument(home)}`
      : 'atlas sync'

  return `Skill staging directory belongs to a recorded removal that stopped before it recorded this folder's identity. ${sync} drops this record and leaves this folder.`
}

// Sets up a Claude removal that stopped before it recorded its staging
// folder, then replaces that empty staging folder with a link to a
// staging-named folder of the user's in the Codex skill folder.
function linkedStaging(layout: 'personal' | 'project', files: boolean) {
  const cwd = fixture()
  const home = layout === 'personal' ? homeFixture() : cwd
  const scope = layout === 'personal' ? ['--scope', 'user', '--home', home] : []
  localSkill(cwd)
  expect(run(cwd, 'init', ...scope).code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'claude', ...scope)
      .code,
  ).toBe(0)

  const options =
    layout === 'personal'
      ? `{ scope: "user", home: ${JSON.stringify(home)} }`
      : '{ scope: "project" }'

  interrupt(
    cwd,
    `removeSkill(process.cwd(), "review-check", ${options}, { afterStaging: () => process.exit(75) })`,
    home,
  )

  const claude = join(home, '.claude/skills')

  const [stage] = readdirSync(claude).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )

  expect(stage).toBeDefined()
  const staging = join(claude, stage!)

  // In the personal layout the Codex skill folder is a link to a folder of
  // the user's, so the target folder reaches doctor only through a link.
  const agents = join(home, '.agents/skills')
  const mine = layout === 'personal' ? join(home, 'mine') : agents
  mkdirSync(mine, { recursive: true })

  if (layout === 'personal') {
    mkdirSync(join(home, '.agents'), { recursive: true })
    symlinkSync(mine, agents, 'dir')
  }

  const target = join(mine, stage!)
  mkdirSync(target)

  if (files) writeFileSync(join(target, 'notes.md'), 'My notes.\n')

  rmdirSync(staging)
  symlinkSync(target, staging, 'dir')

  return { cwd, home, scope, staging, target }
}

// Doctor never resolves a link at a journal's staging path. It gives the
// advice sync gives, the command that deletes only the link, and never a
// command that deletes the folder the link leads to.
test.each([
  ['personal', true],
  ['personal', false],
  ['project', true],
  ['project', false],
] as const)(
  'doctor gives sync advice for a link at the staging path in the %s layout (target with files: %p)',
  (layout, files) => {
    const { cwd, home, scope, staging, target } = linkedStaging(layout, files)
    const link = linkDeleteCommand(staging)

    const doctor = run(cwd, 'doctor', ...scope).stdout
    expect(doctor).toContain(reason(layout, home))
    expect(doctor).toContain(link)

    // The personal target reaches doctor only through a linked host folder.
    // The project target is a staging-named folder that no record names, and
    // the journal's staging link leads to it. Neither gets a delete command.
    expect(doctor).not.toContain(folderDeleteCommand(target))

    if (layout === 'project')
      expect(doctor).toContain('left from an interrupted run')

    const sync = run(cwd, 'sync', ...scope)
    expect(sync.code).toBe(0)
    expect(sync.stderr).toContain(link)
    expect(sync.stdout + sync.stderr).not.toContain(folderDeleteCommand(target))
    expect(existsSync(target)).toBe(true)

    if (files)
      expect(readFileSync(join(target, 'notes.md'), 'utf8')).toBe('My notes.\n')
  },
)

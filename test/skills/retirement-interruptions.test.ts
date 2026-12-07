import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  cpSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { childEnvironment } from '../support/child-environment.ts'
import { fileIdentity } from '../../src/files/index.ts'
import {
  folderDeleteCommand,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { success, successWithWarnings, expectNoOutput } = skillsSupport
const { test } = homesSupport

const { fixture, localSkill, run, selectProjectHosts, instructions } =
  skillsSupport

const skillsModule = fileURLToPath(
  new URL('../../src/skills/index.ts', import.meta.url),
)

const removalModule = fileURLToPath(
  new URL('../../src/skills/removal/index.ts', import.meta.url),
)

const filesModule = fileURLToPath(
  new URL('../../src/files/index.ts', import.meta.url),
)

// Runs the skills part of sync and exits after the nth file the retirement
// deletes, as a crash would. Only the skill write lock is taken.
function interruptRetirement(cwd: string, count: number) {
  const child = Bun.spawnSync(
    [
      process.execPath,
      '-e',
      `import { prepareSkillSync } from ${JSON.stringify(skillsModule)};
const sync = await prepareSkillSync(process.cwd(), { scope: "project", flags: "" });
let n = 0;
await sync.withWrite(new Set(), async () => sync.apply(sync.validate(), { afterRemove: () => { if (++n === ${count}) process.exit(75) } }));`,
    ],
    { env: childEnvironment({}), cwd },
  )

  expect(child.stderr.toString()).toBe('')
  expect(child.exitCode).toBe(75)
  rmSync(join(cwd, '.atlas/.skill-write-lock'), { recursive: true })
}

// Runs the skills part of sync up to the removal journal of the first copy
// it retires and exits before Atlas moves that copy, as a crash would.
function journalRetirement(cwd: string) {
  const child = Bun.spawnSync(
    [
      process.execPath,
      '-e',
      `import { prepareSkillSync } from ${JSON.stringify(skillsModule)};
import { journalRemoval } from ${JSON.stringify(removalModule)};
import { pathValue } from ${JSON.stringify(filesModule)};
const sync = await prepareSkillSync(process.cwd(), { scope: "project", flags: "" });
await sync.withWrite(new Set(), async () => {
  const { plan } = sync.validate().copies[0];
  const copy = plan.obsolete[0];
  const { source, revision, sha256 } = copy.pin;
  journalRemoval({ root: pathValue(process.cwd()), scope: "project", name: copy.name, route: copy, ownership: { source, revision, sha256, legacySource: plan.legacySource, catalogRoot: plan.catalogRoot }, owned: () => true });
  process.exit(75);
});`,
    ],
    { env: childEnvironment({}), cwd },
  )

  expect(child.stderr.toString()).toBe('')
  expect(child.exitCode).toBe(75)
  rmSync(join(cwd, '.atlas/.skill-write-lock'), { recursive: true })
}

function staging(cwd: string, dir = '.agents/skills') {
  return readdirSync(join(cwd, dir)).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )
}

function removals(cwd: string) {
  return readdirSync(join(cwd, '.atlas/skill-removals'))
}

// Installs a codex copy with a few files, then selects claude instead, so
// the next sync retires the codex copy.
function retiring(cwd: string) {
  const source = localSkill(cwd)
  for (const name of ['a.md', 'b.md', 'c.md'])
    writeFileSync(join(source, name), `${name}\n`)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  selectProjectHosts(cwd, ['claude'])

  return join(cwd, '.agents/skills/review-check')
}

// A host change retires the codex copy. A kill partway through leaves part
// of it, and the next sync finishes the retirement from its journal.
test.each([1, 3])(
  'sync finishes a retirement interrupted after %p deletions',
  (count) => {
    const cwd = fixture()
    const source = localSkill(cwd)
    for (const name of ['a.md', 'b.md', 'c.md'])
      writeFileSync(join(source, name), `${name}\n`)
    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    selectProjectHosts(cwd, ['claude'])
    interruptRetirement(cwd, count)
    expect(staging(cwd)).toHaveLength(1)
    expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toHaveLength(1)

    expect(success(cwd, 'sync', '--dry-run').stdout).toContain(
      'Would finish interrupted removal',
    )

    const sync = success(cwd, 'sync')

    expect(sync.stdout).toContain(
      'Finished interrupted removal of skill copy at',
    )

    expectNoOutput(sync, 'local edits')
    expect(staging(cwd)).toEqual([])
    expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual([])
    expect(existsSync(join(cwd, '.agents/skills/review-check'))).toBe(false)

    expect(
      readFileSync(join(cwd, '.claude/skills/review-check/SKILL.md'), 'utf8'),
    ).toBe(instructions)

    expect(run(cwd, 'doctor').code).toBe(0)
  },
)

test('sync retires a copy through a removal journal it then drops', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  selectProjectHosts(cwd, ['claude'])

  expect(success(cwd, 'sync').stdout).toContain(
    'Removed obsolete skill copy at',
  )

  expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual([])
  expect(staging(cwd)).toEqual([])
  expect(existsSync(join(cwd, '.agents/skills/review-check'))).toBe(false)
})

// The user edits or adds a file in the copy after Atlas journaled its
// retirement and before it moved anything. Recovery keeps the copy with the
// command that deletes it and drops the journal and the empty staging folder.
test.each([
  ['edits a file', 'a.md'],
  ['adds a file', 'notes.md'],
])(
  'sync keeps a copy whose user %s before an interrupted retirement moved it',
  (_, file) => {
    const cwd = fixture()
    const folder = retiring(cwd)
    journalRetirement(cwd)
    expect(removals(cwd)).toHaveLength(1)
    expect(staging(cwd)).toHaveLength(1)
    writeFileSync(join(folder, file), 'Mine.\n')
    const identity = fileIdentity(folder)

    expect(successWithWarnings(cwd, 'sync', '--dry-run').stderr).toContain(
      `Would keep skill copy at ${shownPath(folder)} from an interrupted removal because it changed after the removal was interrupted.\nTo delete it, run:\n  ${folderDeleteCommand(folder)}`,
    )

    const sync = successWithWarnings(cwd, 'sync')

    expect(sync.stderr).toContain(
      `Kept skill copy at ${shownPath(folder)} from an interrupted removal because it changed after the removal was interrupted.\nTo delete it, run:\n  ${folderDeleteCommand(folder)}`,
    )

    expect(readFileSync(join(folder, file), 'utf8')).toBe('Mine.\n')
    expect(fileIdentity(folder)).toBe(identity)
    expect(removals(cwd)).toEqual([])
    expect(staging(cwd)).toEqual([])
    expect(run(cwd, 'sync').code).toBe(0)
    expect(run(cwd, 'doctor').stdout).not.toContain('skill-removals')
  },
)

// An editor that saves a file by replacing it gives the file a new identity
// and keeps its content. Recovery checks a copy that Atlas has not moved yet
// as a fresh retirement does, by its folder and its content, so it finishes
// the removal instead of keeping the copy as changed.
test('sync finishes an interrupted retirement after an editor saved a file unchanged', () => {
  const cwd = fixture()
  const folder = retiring(cwd)
  journalRetirement(cwd)
  const file = join(folder, 'a.md')
  const identity = fileIdentity(file)
  const saved = join(cwd, 'a.md.saving')
  writeFileSync(saved, readFileSync(file))
  renameSync(saved, file)
  expect(fileIdentity(file)).not.toBe(identity)

  const preview = success(cwd, 'sync', '--dry-run')
  expectNoOutput(preview, 'Would keep skill copy')

  const sync = success(cwd, 'sync')

  expect(sync.stdout).toContain(
    `Finished interrupted removal of skill copy at ${shownPath(folder)}.`,
  )

  expectNoOutput(sync, 'Kept skill copy')
  expect(existsSync(folder)).toBe(false)
  expect(removals(cwd)).toEqual([])
  expect(staging(cwd)).toEqual([])
  expect(run(cwd, 'doctor').code).toBe(0)
})

// OpenCode reads .claude/skills, but sync installs its copy in .agents/skills
// once Claude goes. Recovery follows the same rule as the retirement.
test('sync finishes an interrupted retirement of a copy OpenCode also reads', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')

  success(
    cwd,
    'skill',
    'add',
    './review-check',
    '--host',
    'claude',
    '--host',
    'opencode',
  )

  successWithWarnings(
    cwd,
    'skill',
    'remove',
    'review-check',
    '--host',
    'claude',
  )

  const folder = join(cwd, '.claude/skills/review-check')
  expect(existsSync(folder)).toBe(true)
  journalRetirement(cwd)

  const sync = success(cwd, 'sync')

  expect(sync.stdout).toContain(
    `Finished interrupted removal of skill copy at ${shownPath(folder)}.`,
  )

  expectNoOutput(sync, 'Kept skill copy')
  expect(existsSync(folder)).toBe(false)
  expect(staging(cwd, '.claude/skills')).toEqual([])
  expect(removals(cwd)).toEqual([])

  expect(
    readFileSync(join(cwd, '.agents/skills/review-check/SKILL.md'), 'utf8'),
  ).toBe(instructions)

  expect(run(cwd, 'doctor').code).toBe(0)
})

// A retirement stopped after its first deletion. The user then selects codex
// again and Atlas 0.2.0, which does not read removal journals, installs a new
// copy at the old path. Recovery deletes only its staged files and leaves the
// new copy alone.
test('sync finishes a partly deleted retirement and leaves a new copy at its old path', () => {
  const cwd = fixture()
  const folder = retiring(cwd)
  interruptRetirement(cwd, 1)
  selectProjectHosts(cwd, ['claude', 'codex'])
  cpSync(join(cwd, 'review-check'), folder, { recursive: true })
  const identity = fileIdentity(folder)
  const sync = successWithWarnings(cwd, 'sync')

  expect(sync.stderr).toContain(
    `Finished interrupted removal of skill copy at ${shownPath(folder)}.`,
  )

  expect(fileIdentity(folder)).toBe(identity)
  expect(readFileSync(join(folder, 'SKILL.md'), 'utf8')).toBe(instructions)
  expect(staging(cwd)).toEqual([])
  expect(removals(cwd)).toEqual([])
  expect(run(cwd, 'sync').code).toBe(0)
})

import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { childEnvironment } from '../support/child-environment.ts'
import { DestinationPlan, pathValue } from '../../src/files/index.ts'
import { renderLine } from '../../src/output/index.ts'
import { planRecovery, recoverSkills } from '../../src/skills/recovery/index.ts'
import { SkillState } from '../../src/skills/state/index.ts'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture, localSkill, run, instructions } = skillsSupport

// A file path, because a URL pathname names no drive on Windows.
const skillsModule = fileURLToPath(
  new URL('../../src/skills/index.ts', import.meta.url),
)

const updated = instructions + '\nUpdated.\n'

// Runs an update with the two-step swap and stops it after the given number
// of moves: one moves the old copy into previous, two also publishes the new
// copy. Sync then plans while a folder of the user's sits at the staging
// path, so the plan sees a copied journal, and the recorded staging folder
// is back before cleanup. Cleanup trusts its own inspection.
function swappedStaging(moves: number) {
  const cwd = fixture()
  const source = localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  writeFileSync(join(source, 'SKILL.md'), updated)

  const child = Bun.spawnSync(
    [
      process.execPath,
      '-e',
      `
    import { renameSync } from 'node:fs';
    import { installSkillLines } from ${JSON.stringify(skillsModule)};
    let moves = 0;
    await installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, {
      exchange: () => false,
      rename: (from, to) => { renameSync(from, to); if (++moves === ${moves}) process.exit(75) },
    });
  `,
    ],
    { env: childEnvironment({}), cwd },
  )

  expect(child.stderr.toString()).toBe('')
  expect(child.exitCode).toBe(75)

  for (const lock of ['.skill-write-lock', '.write-lock'])
    rmSync(join(cwd, '.atlas', lock), { recursive: true })

  const base = join(cwd, '.agents/skills')
  const target = join(base, 'review-check')

  const staging = join(
    base,
    readdirSync(base).find((name) => name.startsWith('.atlas-staging-'))!,
  )

  expect(existsSync(join(staging, 'previous/SKILL.md'))).toBe(true)

  const aside = join(cwd, 'staging-aside')
  const theirs = join(cwd, 'theirs')
  renameSync(staging, aside)
  mkdirSync(staging)
  writeFileSync(join(staging, 'notes.md'), 'My notes.\n')

  const root = pathValue(cwd)

  const project = { scope: 'project' as const, flags: '' }

  const [entry] = planRecovery(
    root,
    project,
    new DestinationPlan(root),
    () => new Set(),
    { state: new SkillState(root, project.scope).read() },
  )

  expect(entry?.copied).toBe(true)
  renameSync(staging, theirs)
  renameSync(aside, staging)

  const [message] = recoverSkills(root, project, [entry!])
  const records = join(cwd, '.atlas/skill-transactions')

  return { cwd, target, staging, records, message: renderLine(message!) }
}

test('cleanup restores a backup that reinspection proves after planning saw a copied staging folder', () => {
  const { target, staging, records, message } = swappedStaging(1)

  expect(message).toBe(
    `Restored interrupted skill backup to ${target.split('\\').join('/')}.`,
  )

  expect(readFileSync(join(target, 'SKILL.md'), 'utf8')).toBe(instructions)
  expect(existsSync(staging)).toBe(false)
  expect(readdirSync(records)).toEqual([])
})

// A published update keeps its journal until the command saves the skill
// state. The plan had dropped that journal, so this run keeps it, and the
// next sync finds the publication and removes it.
test('the next sync finishes a publication that reinspection proves after planning saw a copied staging folder', () => {
  const { cwd, target, staging, records, message } = swappedStaging(2)

  expect(message).toBe(
    `Recovered recorded skill publication at ${target.split('\\').join('/')}.`,
  )

  expect(message).not.toContain('Discarded')
  expect(readFileSync(join(target, 'SKILL.md'), 'utf8')).toBe(updated)
  expect(existsSync(staging)).toBe(false)
  expect(readdirSync(records)).toHaveLength(1)

  const sync = run(cwd, 'sync')
  expect(sync.stderr).toBe('')
  expect(sync.code).toBe(0)
  expect(readdirSync(records)).toEqual([])

  // The update stopped before it saved the lock, so sync installs the
  // locked version.
  expect(readFileSync(join(target, 'SKILL.md'), 'utf8')).toBe(instructions)
})

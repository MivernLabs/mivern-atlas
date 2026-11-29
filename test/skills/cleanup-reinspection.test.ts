import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { DestinationPlan, pathValue } from '../../src/files/index.ts'
import {
  cleanTransaction,
  planRecovery,
} from '../../src/skills/recovery/index.ts'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture, localSkill, run, instructions } = skillsSupport

// A file path, because a URL pathname names no drive on Windows.
const skillsModule = fileURLToPath(
  new URL('../../src/skills/index.ts', import.meta.url),
)

// An update stopped right after it moved the old copy into previous. Sync
// planned while another folder sat at the staging path, so the plan saw a
// copied journal. The recorded staging folder was back before cleanup, and
// cleanup trusts its own inspection, so it restores the backup instead of
// dropping the journal.
test('cleanup restores a backup that reinspection proves after planning saw a copied staging folder', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

  const child = Bun.spawnSync(
    [
      process.execPath,
      '-e',
      `
    import { renameSync } from 'node:fs';
    import { installSkillLines } from ${JSON.stringify(skillsModule)};
    await installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, {
      exchange: () => false,
      rename: (from, to) => { renameSync(from, to); process.exit(75) },
    });
  `,
    ],
    { cwd },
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
  expect(existsSync(target)).toBe(false)

  const aside = join(cwd, 'staging-aside')
  renameSync(staging, aside)
  mkdirSync(staging)

  const root = pathValue(cwd)

  const [entry] = planRecovery(
    root,
    'project',
    new DestinationPlan(root),
    () => new Set(),
  )

  expect(entry?.copied).toBe(true)
  rmdirSync(staging)
  renameSync(aside, staging)

  cleanTransaction(root, 'project', entry!)

  expect(readFileSync(join(target, 'SKILL.md'), 'utf8')).toBe(instructions)
  expect(existsSync(staging)).toBe(false)
  expect(readdirSync(join(cwd, '.atlas/skill-transactions'))).toEqual([])
})

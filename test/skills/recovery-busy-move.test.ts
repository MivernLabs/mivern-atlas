import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { childEnvironment } from '../support/child-environment.ts'
import { DestinationPlan, pathValue } from '../../src/files/index.ts'
import { planRecovery, recoverSkills } from '../../src/skills/recovery/index.ts'
import { SkillState } from '../../src/skills/state/index.ts'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture, localSkill, run, instructions } = skillsSupport

// A file path, because a URL pathname names no drive on Windows.
const skillsModule = fileURLToPath(
  new URL('../../src/skills/index.ts', import.meta.url),
)

test('recovery names a destination that appears between busy moves of the backup', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

  // The update stops after it moves the old copy into previous, so recovery
  // must move that backup back to the copy's path.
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

  const backup = join(staging, 'previous')
  expect(existsSync(join(backup, 'SKILL.md'))).toBe(true)
  expect(existsSync(target)).toBe(false)

  const root = pathValue(cwd)
  const project = { scope: 'project' as const, flags: '' }

  const recoveries = planRecovery(
    root,
    project,
    new DestinationPlan(root),
    () => new Set(),
    { state: new SkillState(root, project.scope).read() },
  )

  let calls = 0
  let thrown: unknown

  try {
    recoverSkills(root, project, recoveries, {
      move: {
        platform: 'win32',
        rename(_, to) {
          calls++
          mkdirSync(to)
          writeFileSync(join(to, 'notes.md'), 'Mine.\n')
          throw Object.assign(new Error('busy'), { code: 'WIN32_32' })
        },
      },
    })
  } catch (error) {
    thrown = error
  }

  expect(thrown).toBeInstanceOf(Error)

  const message = (thrown as Error).message

  expect(message).toContain(
    `Check this entry: ${target.split('\\').join('/')}. Atlas keeps the journal.`,
  )

  expect(message).toContain('Then run atlas sync')

  expect(calls).toBe(1)
  expect(readFileSync(join(target, 'notes.md'), 'utf8')).toBe('Mine.\n')
  expect(readFileSync(join(backup, 'SKILL.md'), 'utf8')).toBe(instructions)
  expect(readdirSync(join(cwd, '.atlas/skill-transactions'))).toHaveLength(1)
})

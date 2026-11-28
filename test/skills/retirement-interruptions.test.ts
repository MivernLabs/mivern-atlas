import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport

const { fixture, localSkill, run, selectProjectHosts, instructions } =
  skillsSupport

const skillsModule = fileURLToPath(
  new URL('../../src/skills/index.ts', import.meta.url),
)

function success(cwd: string, ...args: string[]) {
  const result = run(cwd, ...args)
  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)

  return result.stdout
}

// Runs the skills part of sync and exits after the nth file the retirement
// deletes, as a crash would. Only the skill write lock is taken.
function interruptRetirement(cwd: string, count: number) {
  const child = Bun.spawnSync(
    [
      process.execPath,
      '-e',
      `import { prepareSkillSync } from ${JSON.stringify(skillsModule)};
const sync = await prepareSkillSync(process.cwd(), "project");
let n = 0;
await sync.withWrite(async () => sync.apply(sync.validate(), { afterRemove: () => { if (++n === ${count}) process.exit(75) } }));`,
    ],
    { cwd },
  )

  expect(child.stderr.toString()).toBe('')
  expect(child.exitCode).toBe(75)
  rmSync(join(cwd, '.atlas/.skill-write-lock'), { recursive: true })
}

function staging(cwd: string) {
  return readdirSync(join(cwd, '.agents/skills')).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )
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

    expect(success(cwd, 'sync', '--dry-run')).toContain(
      'Would finish interrupted removal',
    )

    const sync = success(cwd, 'sync')
    expect(sync).toContain('Finished interrupted removal of skill copy at')
    expect(sync).not.toContain('local edits')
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
  expect(success(cwd, 'sync')).toContain('Removed obsolete skill copy at')
  expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual([])
  expect(staging(cwd)).toEqual([])
  expect(existsSync(join(cwd, '.agents/skills/review-check'))).toBe(false)
})

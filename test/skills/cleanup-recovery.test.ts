import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  writeFileSync,
  readdirSync,
  existsSync,
  readFileSync,
  rmSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture, localSkill, run, instructions } = skillsSupport

// A file path, because a URL pathname names no drive on Windows.
const skillsModule = fileURLToPath(
  new URL('../../src/skills/index.ts', import.meta.url),
)

const updated = instructions + '\nUpdated.\n'

// Windows has no atomic exchange, so it always takes the two-step swap, which
// leaves the former copy in previous. The exchange leaves it in staged.
const swaps = [
  { swap: 'two-step', former: 'previous', hook: 'exchange: () => false,' },
  ...(process.platform === 'win32'
    ? []
    : [{ swap: 'exchange', former: 'staged', hook: '' }]),
]

// Publishes an update, then stops the process after cleanup removes the first
// entry of the former copy. Cleanup removes entries in reverse order, so
// SKILL.md goes before the ownership marker.
function interruptCleanup(hook: string) {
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
    import { installSkillLines } from ${JSON.stringify(skillsModule)};
    await installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, {
      ${hook}
      afterRemove: () => process.exit(75),
    });
  `,
    ],
    { cwd },
  )

  expect(child.exitCode).toBe(75)

  // skill add holds the manifest lock as well, so the stopped process left both.
  for (const lock of ['.skill-write-lock', '.write-lock'])
    rmSync(join(cwd, '.atlas', lock), { recursive: true })

  const base = join(cwd, '.agents/skills')

  const staging = join(
    base,
    readdirSync(base).find((name) => name.startsWith('.atlas-staging-'))!,
  )

  return { cwd, target: join(base, 'review-check'), staging }
}

for (const { swap, former, hook } of swaps) {
  test(`sync finishes a ${swap} cleanup interrupted after a partial removal`, () => {
    const { cwd, target, staging } = interruptCleanup(hook)
    const records = join(cwd, '.atlas/skill-transactions')

    expect(readdirSync(staging)).toEqual([former])
    expect(existsSync(join(staging, former, 'SKILL.md'))).toBe(false)
    expect(existsSync(join(staging, former, '.atlas-skill.json'))).toBe(true)
    expect(readFileSync(join(target, 'SKILL.md'), 'utf8')).toBe(updated)
    const record = readdirSync(records)
    expect(record).toHaveLength(1)

    expect(
      JSON.parse(readFileSync(join(records, record[0]!), 'utf8')).cleaning,
    ).toBe(true)

    const preview = run(cwd, 'sync', '--dry-run')
    expect(preview.code).toBe(0)
    expect(preview.stdout).toContain('Would recover recorded skill publication')
    expect(existsSync(staging)).toBe(true)
    const sync = run(cwd, 'sync')
    expect(sync.code).toBe(0)
    expect(sync.stdout).toContain('Recovered recorded skill publication')
    expect(existsSync(staging)).toBe(false)
    expect(readdirSync(records)).toEqual([])
    // The stopped command never saved its lock, so sync then returns the copy
    // to the locked revision.
    expect(sync.stdout).toContain(`update: ${target.replaceAll('\\', '/')}`)
    expect(readFileSync(join(target, 'SKILL.md'), 'utf8')).toBe(instructions)
    expect(run(cwd, 'doctor').code).toBe(0)
  })

  test.each(['keep.txt', `${former}/SKILL.md`, `${former}/.atlas-skill.json`])(
    `sync preserves an unexpected or modified entry at %s after an interrupted ${swap} cleanup`,
    (changed) => {
      const { cwd, staging } = interruptCleanup(hook)
      writeFileSync(join(staging, changed), 'Keep for manual recovery.\n')
      const result = run(cwd, 'sync')
      expect(result.code).toBe(1)
      expect(result.stderr).toContain('for manual recovery')

      expect(readFileSync(join(staging, changed), 'utf8')).toBe(
        'Keep for manual recovery.\n',
      )

      expect(readdirSync(join(cwd, '.atlas/skill-transactions'))).toHaveLength(
        1,
      )
    },
  )
}

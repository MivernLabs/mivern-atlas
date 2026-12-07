import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  writeFileSync,
  readdirSync,
  existsSync,
  mkdirSync,
  rmSync,
  readFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { childEnvironment } from '../support/child-environment.ts'
import {
  diagnosticRow,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, localSkill, run, instructions, selectProjectHosts } =
  skillsSupport

// A file path, because a URL pathname names no drive on Windows.
const skillsModule = fileURLToPath(
  new URL('../../src/skills/index.ts', import.meta.url),
)

test('sync restores a recorded interrupted backup and doctor reports unrecorded and legacy staging', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  const base = join(cwd, '.agents/skills')
  const target = join(base, 'review-check')
  const records = join(cwd, '.atlas/skill-transactions')
  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

  const child = Bun.spawnSync(
    [
      process.execPath,
      '-e',
      `
    import { renameSync } from "node:fs";
    import { basename } from "node:path";
    import { installSkillLines } from ${JSON.stringify(skillsModule)};
    await installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, {
      exchange: () => false,
      rename(from, to) {
        renameSync(from, to);
        if (basename(to) === "previous") process.exit(75);
      },
    });
  `,
    ],
    { env: childEnvironment({}), cwd },
  )

  expect(child.exitCode).toBe(75)
  const journals = readdirSync(records)
  expect(journals).toHaveLength(1)
  expect(existsSync(target)).toBe(false)
  const userNotes = join(base, '.atlas-staging-notes/personal.md')
  const legacy = join(cwd, '.agents/.atlas-skill-K89z1A/SKILL.md')

  for (const file of [userNotes, legacy]) {
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, '# Keep this\n')
  }

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(0)

  // The process stopped, so the next command takes its locks over.
  expect(doctor.stdout).toMatch(
    diagnosticRow('warn', '.atlas/.skill-write-lock'),
  )

  expect(doctor.stdout).not.toContain('is missing from')

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      shownPath(join('.atlas', 'skill-transactions', journals[0]!)),
      `Would restore interrupted skill backup to ${shownPath(target)}.`,
    ),
  )

  // A staging folder that no journal names is left from a crash. Folders that
  // hold unexpected entries get no delete command. The journal's own folder
  // waits for sync.
  expect(doctor.stdout).toMatch(
    / {2}! \.agents\/skills\/\.atlas-staging-review-check\.\S+ {2,}Skill staging directory belongs to a recorded transaction. Run atlas sync to recover it./,
  )

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      `.agents/skills/.atlas-staging-notes`,
      `Skill staging directory is left from an interrupted run. Confirm no Atlas process is running.\nThis folder may hold a skill copy. Atlas prints no command to delete this folder.`,
    ),
  )

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      `.agents/.atlas-skill-K89z1A`,
      `Skill staging directory is left from an interrupted run. Confirm no Atlas process is running.\nThis folder may hold a skill copy. Atlas prints no command to delete this folder.`,
    ),
  )

  // skill add holds the manifest lock as well, so the killed process left both.
  expect(doctor.stdout).toMatch(diagnosticRow('warn', '.atlas/.write-lock'))
  for (const lock of ['.skill-write-lock', '.write-lock'])
    rmSync(join(cwd, '.atlas', lock), { recursive: true })
  const preview = run(cwd, 'sync', '--dry-run')
  expect(preview.code).toBe(0)
  expect(preview.stdout).toContain('Would restore interrupted skill backup')
  expect(existsSync(target)).toBe(false)
  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(0)
  expect(sync.stdout).toContain('Restored interrupted skill backup')
  expect(readFileSync(join(target, 'SKILL.md'), 'utf8')).toBe(instructions)
  expect(readdirSync(records)).toEqual([])
  expect(readFileSync(userNotes, 'utf8')).toBe('# Keep this\n')
  expect(readFileSync(legacy, 'utf8')).toBe('# Keep this\n')
  expect(run(cwd, 'doctor').code).toBe(0)
})

function interruptUpdate(
  cwd: string,
  host: string,
  phase: 'backup' | 'publication',
) {
  const child = Bun.spawnSync(
    [
      process.execPath,
      '-e',
      `
    import { renameSync } from "node:fs";
    import { basename } from "node:path";
    import { installSkillLines } from ${JSON.stringify(skillsModule)};
    await installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: [${JSON.stringify(host)}] }, undefined, {
      exchange: () => false,
      rename(from, to) {
        renameSync(from, to);
        if (${phase === 'backup' ? 'basename(to) === "previous"' : 'basename(from) === "staged"'}) process.exit(75);
      },
    });
  `,
    ],
    { env: childEnvironment({}), cwd },
  )

  expect(child.exitCode).toBe(75)
  // skill add holds the manifest lock as well, so the killed process left both.
  for (const lock of ['.skill-write-lock', '.write-lock'])
    rmSync(join(cwd, '.atlas', lock), { recursive: true })
}

test.each(['keep.txt', 'staged/SKILL.md', 'previous/SKILL.md'])(
  'recovery preserves an unexpected or modified transaction entry at %s',
  (changed) => {
    const cwd = fixture()
    const source = localSkill(cwd)
    expect(run(cwd, 'init').code).toBe(0)

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
    ).toBe(0)

    writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')
    interruptUpdate(cwd, 'codex', 'backup')
    const base = join(cwd, '.agents/skills')

    const staging = join(
      base,
      readdirSync(base).find((name) => name.startsWith('.atlas-staging-'))!,
    )

    writeFileSync(join(staging, changed), 'Keep for manual recovery.\n')
    const result = run(cwd, 'sync')
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('for manual recovery')

    expect(readFileSync(join(staging, changed), 'utf8')).toBe(
      'Keep for manual recovery.\n',
    )

    expect(existsSync(join(staging, 'previous/.atlas-skill.json'))).toBe(true)
    expect(existsSync(join(staging, 'staged/.atlas-skill.json'))).toBe(true)
    expect(readdirSync(join(cwd, '.atlas/skill-transactions'))).toHaveLength(1)
  },
)

test('sync retires a verified publication journal after the covering set changes', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'claude').code,
  ).toBe(0)

  const updated = instructions + '\nUpdated.\n'
  writeFileSync(join(source, 'SKILL.md'), updated)
  interruptUpdate(cwd, 'claude', 'publication')
  const former = join(cwd, '.claude/skills/review-check')
  expect(readFileSync(join(former, 'SKILL.md'), 'utf8')).toBe(updated)
  selectProjectHosts(cwd, ['codex'])
  const result = run(cwd, 'sync')
  expect(result.code).toBe(0)
  expect(result.stdout).toContain('Recovered recorded skill publication')
  expect(result.stdout).toContain('Removed obsolete skill copy')
  expect(existsSync(former)).toBe(false)
  expect(readdirSync(join(cwd, '.atlas/skill-transactions'))).toEqual([])
  expect(run(cwd, 'doctor').code).toBe(0)
})

test('sync retires a verified publication from an interrupted update of a deselected skill', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'claude').code,
  ).toBe(0)

  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')
  interruptUpdate(cwd, 'claude', 'publication')
  writeFileSync(join(cwd, 'atlas.skills.json'), '{"schema":1,"skills":{}}')
  const result = run(cwd, 'sync')
  expect(result.code).toBe(0)
  expect(result.stdout).toContain('Removed obsolete skill copy')
  expect(existsSync(join(cwd, '.claude/skills/review-check'))).toBe(false)
  expect(readdirSync(join(cwd, '.atlas/skill-transactions'))).toEqual([])
})

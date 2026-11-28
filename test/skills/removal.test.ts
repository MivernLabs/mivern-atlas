import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  writeFileSync,
  readdirSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test, homeTest } = homesSupport
const { fixture, homeFixture, localSkill, run, instructions } = skillsSupport

// A file path, because a URL pathname names no drive on Windows.
const skillsModule = fileURLToPath(
  new URL('../../src/skills/index.ts', import.meta.url),
)

const empty = { schema: 1, skills: {} }

function json(path: string) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function install(cwd: string, ...hosts: string[]) {
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  const args = hosts.flatMap((host) => ['--host', host])
  expect(run(cwd, 'skill', 'add', './review-check', ...args).code).toBe(0)
}

// Kills a removal at a hook, as a crash would. The process leaves both write
// locks, which a user removes after confirming that no Atlas process runs.
function interrupt(cwd: string, hook: string) {
  const child = Bun.spawnSync(
    [
      process.execPath,
      '-e',
      `
    import { removeSkill } from ${JSON.stringify(skillsModule)};
    await removeSkill(process.cwd(), "review-check", { scope: "project" }, { ${hook}: () => process.exit(75) });
  `,
    ],
    { cwd },
  )

  expect(child.exitCode).toBe(75)

  for (const lock of ['.skill-write-lock', '.write-lock']) {
    expect(existsSync(join(cwd, '.atlas', lock))).toBe(true)
    rmSync(join(cwd, '.atlas', lock), { recursive: true })
  }
}

function copies(cwd: string) {
  return ['.agents', '.claude', '.kiro'].filter((dir) =>
    existsSync(join(cwd, dir, 'skills/review-check')),
  )
}

test('skill remove deletes managed copies and records, then allows another source', () => {
  const cwd = fixture()
  install(cwd, 'codex', 'claude')
  expect(copies(cwd)).toEqual(['.agents', '.claude'])
  const preview = run(cwd, 'skill', 'remove', 'review-check', '--dry-run')
  expect(preview.code).toBe(0)
  expect(preview.stdout).toContain('Would remove skill copy at')
  expect(copies(cwd)).toEqual(['.agents', '.claude'])
  const removed = run(cwd, 'skill', 'remove', 'review-check')
  expect(removed.stderr).toBe('')
  expect(removed.code).toBe(0)
  expect(removed.stdout).toContain('Removed skill review-check')
  expect(copies(cwd)).toEqual([])
  expect(json(join(cwd, 'atlas.skills.json'))).toEqual(empty)
  expect(json(join(cwd, 'atlas.skills.lock.json'))).toEqual(empty)
  expect(json(join(cwd, '.atlas/skill-installs.json'))).toEqual(empty)
  expect(readdirSync(join(cwd, '.atlas/skill-transactions'))).toEqual([])
  expect(run(cwd, 'sync').code).toBe(0)
  expect(copies(cwd)).toEqual([])
  expect(run(cwd, 'doctor').code).toBe(0)
  mkdirSync(join(cwd, 'other/review-check'), { recursive: true })
  const other = instructions + '\nAnother source.\n'
  writeFileSync(join(cwd, 'other/review-check/SKILL.md'), other)

  const added = run(
    cwd,
    'skill',
    'add',
    './other/review-check',
    '--host',
    'claude',
  )

  expect(added.stderr).toBe('')
  expect(added.code).toBe(0)

  expect(
    readFileSync(join(cwd, '.claude/skills/review-check/SKILL.md'), 'utf8'),
  ).toBe(other)

  expect(run(cwd, 'doctor').code).toBe(0)

  expect(run(cwd, 'skill', 'remove', 'missing').stderr).toContain(
    'Skill "missing" is not installed in this project.',
  )
})

test('skill remove --host removes only copies that no remaining host reads', () => {
  const cwd = fixture()
  install(cwd, 'codex', 'claude', 'kiro')
  const result = run(cwd, 'skill', 'remove', 'review-check', '--host', 'codex')
  expect(result.code).toBe(0)
  expect(result.stdout).toContain('It stays selected for claude, kiro.')
  expect(result.stdout).not.toContain('Kept skill copy')
  expect(copies(cwd)).toEqual(['.claude', '.kiro'])

  expect(
    json(join(cwd, 'atlas.skills.json')).skills['review-check'].hosts,
  ).toEqual(['claude', 'kiro'])

  expect(run(cwd, 'sync').stdout).not.toContain('install:')
  expect(copies(cwd)).toEqual(['.claude', '.kiro'])
  expect(run(cwd, 'doctor').code).toBe(0)

  // OpenCode also reads .claude/skills, so that copy stays.
  const shared = fixture()
  install(shared, 'claude', 'opencode')

  const kept = run(
    shared,
    'skill',
    'remove',
    'review-check',
    '--host',
    'claude',
  )

  expect(kept.code).toBe(0)
  expect(kept.stdout).toContain('because other selected hosts read it')
  expect(copies(shared)).toEqual(['.claude'])
  expect(run(shared, 'sync').code).toBe(0)
  expect(run(shared, 'doctor').code).toBe(0)

  expect(
    run(shared, 'skill', 'remove', 'review-check', '--host', 'kiro').stderr,
  ).toContain('Skill "review-check" is not selected for kiro.')
})

test('skill remove refuses an edited copy and changes nothing', () => {
  const cwd = fixture()
  install(cwd, 'codex', 'claude')
  const edited = join(cwd, '.claude/skills/review-check/SKILL.md')
  writeFileSync(edited, instructions + '\nMine.\n')
  const manifest = readFileSync(join(cwd, 'atlas.skills.json'), 'utf8')
  const sync = run(cwd, 'sync')
  const result = run(cwd, 'skill', 'remove', 'review-check')
  expect(result.code).toBe(1)
  expect(result.stderr).toContain('has local edits. Back it up before')
  expect(sync.stderr).toContain('has local edits. Back it up before')
  expect(copies(cwd)).toEqual(['.agents', '.claude'])
  expect(readFileSync(edited, 'utf8')).toBe(instructions + '\nMine.\n')
  expect(readFileSync(join(cwd, 'atlas.skills.json'), 'utf8')).toBe(manifest)
  expect(readdirSync(join(cwd, '.atlas/skill-transactions'))).toEqual([])
  expect(readdirSync(join(cwd, '.claude/skills'))).toEqual(['review-check'])
})

test('skill remove rejects flags that apply only to skill add', () => {
  const cwd = fixture()

  for (const flag of [
    ['--name', 'x'],
    ['--ref', 'main'],
    ['--path', 'x'],
  ]) {
    const result = run(cwd, 'skill', 'remove', 'review-check', ...flag)
    expect(result.code).toBe(2)
    expect(result.stderr).toContain('atlas skill remove takes the skill name')
  }
})

homeTest('personal skill remove clears the local install records', () => {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  localSkill(cwd)
  mkdirSync(join(home, '.claude'))
  expect(run(cwd, 'init', ...scope).code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex', ...scope)
      .code,
  ).toBe(0)

  const removed = run(cwd, 'skill', 'remove', 'review-check', ...scope)
  expect(removed.stderr).toBe('')
  expect(removed.code).toBe(0)
  expect(existsSync(join(home, '.agents/skills/review-check'))).toBe(false)
  expect(json(join(home, '.atlas/atlas.skills.json'))).toEqual(empty)
  expect(json(join(home, '.atlas/atlas.skills.lock.json'))).toEqual(empty)
  expect(json(join(home, '.atlas/skill-installs.json'))).toEqual(empty)
  expect(run(cwd, 'sync', ...scope).code).toBe(0)
  expect(run(cwd, 'doctor', ...scope).code).toBe(0)
})

test.each([
  ['after the first journal', 'afterJournal'],
  ['after the state write', 'afterWrite'],
  ['during deletion', 'afterRemove'],
])('sync finishes a removal interrupted %s', (_, hook) => {
  const cwd = fixture()
  install(cwd, 'codex', 'claude')

  interrupt(cwd, hook)

  expect(readdirSync(join(cwd, '.atlas/skill-transactions')).length).toBe(
    hook.startsWith('afterJournal') ? 1 : 2,
  )

  const doctor = run(cwd, 'doctor')

  expect(doctor.stdout).toContain(
    'Recorded skill transaction needs manual review',
  )

  const preview = run(cwd, 'sync', '--dry-run')
  expect(preview.stdout).toContain('Would finish interrupted removal')
  const sync = run(cwd, 'sync')
  expect(sync.stderr).toBe('')
  expect(sync.code).toBe(0)
  expect(sync.stdout).toContain('Finished interrupted removal')
  expect(readdirSync(join(cwd, '.atlas/skill-transactions'))).toEqual([])

  for (const dir of ['.agents/skills', '.claude/skills'])
    expect(
      readdirSync(join(cwd, dir)).filter((name) => name.startsWith('.atlas')),
    ).toEqual([])

  // Interrupted before the state write, the skill stays selected and sync
  // reinstalls the copy that recovery removed.
  if (hook.startsWith('afterJournal')) {
    expect(copies(cwd)).toEqual(['.agents', '.claude'])
    expect(run(cwd, 'doctor').code).toBe(0)
    expect(run(cwd, 'skill', 'remove', 'review-check').code).toBe(0)
  }

  expect(copies(cwd)).toEqual([])
  expect(json(join(cwd, 'atlas.skills.json'))).toEqual(empty)
  expect(run(cwd, 'doctor').code).toBe(0)
})

test('a later skill add finishes an interrupted removal of the same name', () => {
  const cwd = fixture()
  install(cwd, 'codex')

  interrupt(cwd, 'afterWrite')
  const added = run(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  expect(added.stderr).toBe('')
  expect(added.stdout).toContain('Finished interrupted removal')
  expect(added.stdout).toContain('install:')
  expect(copies(cwd)).toEqual(['.agents'])
  expect(run(cwd, 'doctor').code).toBe(0)
})

test('an interrupted removal of a changed copy stays for manual review', () => {
  const cwd = fixture()
  install(cwd, 'codex')

  interrupt(cwd, 'afterWrite')
  const changed = join(cwd, '.agents/skills/review-check/SKILL.md')
  writeFileSync(changed, instructions + '\nChanged after the journal.\n')
  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain('for manual recovery')
  expect(readFileSync(changed, 'utf8')).toContain('Changed after the journal.')
  expect(readdirSync(join(cwd, '.atlas/skill-transactions'))).toHaveLength(1)
})

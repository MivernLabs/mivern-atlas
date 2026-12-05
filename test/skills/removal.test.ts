import { join } from 'node:path'
import {
  writeFileSync,
  readdirSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  folderDeleteCommand,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test, homeTest } = homesSupport

const {
  fixture,
  homeFixture,
  localSkill,
  run,
  instructions,
  interruptRemoval,
} = skillsSupport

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
  expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual([])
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

  // A name without a selection, lock entry or journal has nothing to remove.
  const missing = run(cwd, 'skill', 'remove', 'missing')
  expect(missing.code).toBe(0)

  expect(missing.stdout).toBe(
    'Skill missing is not selected in this project. Nothing to remove.\n',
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

  // OpenCode also reads .claude/skills, so that copy stays until sync moves
  // it to .agents/skills, OpenCode's covering folder without Claude.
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

  expect(kept.stderr).toContain(
    `Kept skill copy at ${shownPath(join(shared, '.claude/skills/review-check'))} because OpenCode reads it until atlas sync moves the copy to ${shownPath(join(shared, '.agents/skills/review-check'))}.`,
  )

  expect(kept.stderr).not.toContain('other selected hosts')
  expect(copies(shared)).toEqual(['.claude'])
  const moved = run(shared, 'sync')
  expect(moved.code).toBe(0)
  expect(moved.stdout).toContain('Removed obsolete skill copy at')
  expect(copies(shared)).toEqual(['.agents'])
  expect(run(shared, 'doctor').code).toBe(0)

  const before = copies(shared)

  const unselected = run(
    shared,
    ...['skill', 'remove', 'review-check', '--host', 'kiro'],
  )

  expect(unselected.code).toBe(0)

  expect(unselected.stdout).toContain(
    'Skill review-check is not selected for kiro, so its removal for it is complete. It stays selected for opencode.',
  )

  expect(copies(shared)).toEqual(before)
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
  expect(result.stderr).toContain('has local edits, so back it up before')
  expect(sync.stderr).toContain('has local edits, so back it up before')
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

    expect(result.stderr).toContain(
      `atlas skill remove does not take ${flag[0]}.`,
    )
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
  ['after the state write', 'afterWrite'],
  ['during deletion', 'afterRemove'],
])('sync finishes a removal interrupted %s', (_, hook) => {
  const cwd = fixture()
  install(cwd, 'codex', 'claude')

  interruptRemoval(cwd, hook)

  expect(readdirSync(join(cwd, '.atlas/skill-removals')).length).toBe(2)
  const doctor = run(cwd, 'doctor')

  const preview = run(cwd, 'sync', '--dry-run')
  const finish = `Would finish interrupted removal of skill copy at ${shownPath(join(cwd, '.agents/skills/review-check'))}.`
  expect(preview.stdout).toContain(finish)

  expect(doctor.stdout).toContain(
    hook === 'afterWrite'
      ? finish
      : 'Recorded skill removal has unfinished cleanup. atlas sync finishes cleanup or names the entry that blocks it.',
  )

  if (hook === 'afterWrite') {
    expect(doctor.stdout).toContain('\natlas sync changes no skill while')
  }

  const sync = run(cwd, 'sync')
  expect(sync.stderr).toBe('')
  expect(sync.code).toBe(0)
  expect(sync.stdout).toContain('Finished interrupted removal')
  expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual([])

  for (const dir of ['.agents/skills', '.claude/skills'])
    expect(
      readdirSync(join(cwd, dir)).filter((name) => name.startsWith('.atlas')),
    ).toEqual([])

  expect(copies(cwd)).toEqual([])
  expect(json(join(cwd, 'atlas.skills.json'))).toEqual(empty)
  expect(run(cwd, 'doctor').code).toBe(0)
})

// Interrupted before the state write, the skill stays selected for every
// host. Recovery applies the remaining-host check of a fresh removal, so it
// keeps each copy and a rerun removes the skill.
test('sync keeps the copies of a removal interrupted after the first journal', () => {
  const cwd = fixture()
  install(cwd, 'codex', 'claude')

  interruptRemoval(cwd, 'afterJournal')
  expect(readdirSync(join(cwd, '.atlas/skill-removals')).length).toBe(1)
  const preview = run(cwd, 'sync', '--dry-run')

  const keep = `Would keep skill copy at ${shownPath(join(cwd, '.agents/skills/review-check'))} from an interrupted removal because other selected hosts read it.`
  expect(preview.stderr).toContain(keep)

  const doctor = run(cwd, 'doctor')
  expect(doctor.stdout).toContain(keep)

  expect(doctor.stdout).toContain(
    'Recorded skill removal has unfinished cleanup. atlas sync finishes cleanup or names the entry that blocks it.',
  )

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(0)

  expect(sync.stderr).toContain(
    'from an interrupted removal because other selected hosts read it.',
  )

  expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual([])
  expect(sync.stdout).not.toContain('install:')
  expect(copies(cwd)).toEqual(['.agents', '.claude'])

  for (const dir of ['.agents/skills', '.claude/skills'])
    expect(
      readdirSync(join(cwd, dir)).filter((name) => name.startsWith('.atlas')),
    ).toEqual([])

  expect(run(cwd, 'doctor').code).toBe(0)
  expect(run(cwd, 'skill', 'remove', 'review-check').code).toBe(0)
  expect(copies(cwd)).toEqual([])
  expect(json(join(cwd, 'atlas.skills.json'))).toEqual(empty)
  expect(run(cwd, 'doctor').code).toBe(0)
})

// A hard link added to a project copy after the interruption keeps its
// content, but Atlas never records or removes a hard-linked file. Recovery
// keeps the copy, and the preview says what the sync does.
test('an interrupted removal keeps a copy that gained a hard link before it moved', () => {
  const cwd = fixture()
  install(cwd, 'codex')
  interruptRemoval(cwd, 'afterWrite')
  const folder = join(cwd, '.agents/skills/review-check')
  linkSync(join(folder, 'SKILL.md'), join(cwd, 'linked.md'))

  const message = (verb: string) =>
    `${verb} skill copy at ${shownPath(folder)} from an interrupted removal because it changed after the removal was interrupted.\nTo delete it, run:\n  ${folderDeleteCommand(folder)}`

  const preview = run(cwd, 'sync', '--dry-run')
  expect(preview.stderr).toContain(message('Would keep'))

  const doctor = run(cwd, 'doctor')
  expect(doctor.stdout).toContain(`${message('Would keep')}\n`)

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(0)
  expect(sync.stderr).toContain(message('Kept'))
  expect(readFileSync(join(folder, 'SKILL.md'), 'utf8')).toBe(instructions)
  expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual([])
  expect(run(cwd, 'sync').code).toBe(0)
})

test('a later skill add finishes an interrupted removal of the same name', () => {
  const cwd = fixture()
  install(cwd, 'codex')

  interruptRemoval(cwd, 'afterWrite')
  const added = run(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  expect(added.stderr).toBe('')
  expect(added.stdout).toContain('Finished interrupted removal')
  expect(added.stdout).toContain('install:')
  expect(copies(cwd)).toEqual(['.agents'])
  expect(run(cwd, 'doctor').code).toBe(0)
})

// The user edits the copy after skill remove saved the state and before it
// moved the copy. Recovery keeps the copy with the command that deletes it,
// and drops the journal and the empty staging folder.
test('an interrupted removal keeps a copy the user changed before it moved', () => {
  const cwd = fixture()
  install(cwd, 'codex')

  interruptRemoval(cwd, 'afterWrite')
  const folder = join(cwd, '.agents/skills/review-check')
  const changed = join(folder, 'SKILL.md')
  writeFileSync(changed, instructions + '\nChanged after the journal.\n')
  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(0)

  expect(sync.stderr).toContain(
    `Kept skill copy at ${shownPath(folder)} from an interrupted removal because it changed after the removal was interrupted.\nTo delete it, run:\n  ${folderDeleteCommand(folder)}`,
  )

  expect(readFileSync(changed, 'utf8')).toContain('Changed after the journal.')
  expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual([])

  expect(
    readdirSync(join(cwd, '.agents/skills')).filter((name) =>
      name.startsWith('.atlas'),
    ),
  ).toEqual([])
})

// A project set up before removal journals moved to .atlas/skill-removals
// has an ignore file without that folder.
test('skill remove adds its journal folder to the state ignore file', () => {
  const cwd = fixture()
  install(cwd, 'codex')
  const ignore = join(cwd, '.atlas/.gitignore')
  const lines = readFileSync(ignore, 'utf8').split('\n')
  expect(lines).toContain('/skill-removals/')

  writeFileSync(
    ignore,
    lines.filter((line) => line !== '/skill-removals/').join('\n'),
  )

  expect(run(cwd, 'skill', 'remove', 'review-check').code).toBe(0)
  expect(readFileSync(ignore, 'utf8').split('\n')).toContain('/skill-removals/')
})

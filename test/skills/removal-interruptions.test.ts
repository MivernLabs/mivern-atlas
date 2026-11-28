import { join } from 'node:path'
import { readdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport

const { fixture, localSkill, run, interrupt, interruptRemoval } = skillsSupport

const empty = { schema: 1, skills: {} }

function json(path: string) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function success(cwd: string, ...args: string[]) {
  const result = run(cwd, ...args)
  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)

  return result.stdout
}

function install(cwd: string) {
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
}

function transactions(cwd: string) {
  return readdirSync(join(cwd, '.atlas/skill-transactions'))
}

function staging(cwd: string) {
  return readdirSync(join(cwd, '.agents/skills')).filter((name) =>
    name.startsWith('.atlas'),
  )
}

const copy = (cwd: string) =>
  existsSync(join(cwd, '.agents/skills/review-check/SKILL.md'))

test('a removal interrupted between the selection and lock writes finishes on sync and a rerun', () => {
  const cwd = fixture()
  install(cwd)
  interruptRemoval(cwd, 'afterSelections')
  expect(json(join(cwd, 'atlas.skills.json'))).toEqual(empty)

  expect(json(join(cwd, 'atlas.skills.lock.json')).skills).toHaveProperty(
    'review-check',
  )

  const sync = success(cwd, 'sync')
  expect(sync).toContain('Finished interrupted removal')
  expect(copy(cwd)).toBe(false)
  expect(transactions(cwd)).toEqual([])
  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(0)

  expect(doctor.stdout).toContain(
    'Skill "review-check" has a lock entry but no selection. Run atlas skill remove review-check to clear it.',
  )

  success(cwd, 'skill', 'remove', 'review-check')
  expect(json(join(cwd, 'atlas.skills.lock.json'))).toEqual(empty)
  expect(json(join(cwd, '.atlas/skill-installs.json'))).toEqual(empty)
  expect(run(cwd, 'doctor').stdout).not.toContain('lock entry but no selection')
})

test('a removal rerun after the same interruption finishes without a sync', () => {
  const cwd = fixture()
  install(cwd)
  interruptRemoval(cwd, 'afterSelections')
  const removed = success(cwd, 'skill', 'remove', 'review-check')
  expect(removed).toContain('Finished interrupted removal')
  expect(copy(cwd)).toBe(false)
  expect(json(join(cwd, 'atlas.skills.lock.json'))).toEqual(empty)
  expect(run(cwd, 'doctor').code).toBe(0)
})

test('a removal interrupted before it records its staging folder is discarded', () => {
  const cwd = fixture()
  install(cwd)
  interruptRemoval(cwd, 'afterStaging')
  expect(transactions(cwd)).toHaveLength(1)
  expect(staging(cwd)).toHaveLength(1)
  const preview = success(cwd, 'sync', '--dry-run')

  expect(preview).toContain(
    'Would discard the record of an interrupted removal',
  )

  const sync = success(cwd, 'sync')
  expect(sync).toContain('Discarded the record of an interrupted removal')
  expect(transactions(cwd)).toEqual([])
  expect(staging(cwd)).toEqual([])
  // The removal stopped before the state write, so the skill stays.
  expect(copy(cwd)).toBe(true)
  expect(run(cwd, 'doctor').code).toBe(0)
  success(cwd, 'skill', 'remove', 'review-check')
  expect(copy(cwd)).toBe(false)
})

test('an install interrupted before it records its staging folder is discarded', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')

  interrupt(
    cwd,
    'installSkill(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { afterStaging: () => process.exit(75) })',
  )

  expect(transactions(cwd)).toHaveLength(1)
  expect(staging(cwd)).toHaveLength(1)
  expect(success(cwd, 'sync')).toContain('Cleaned recorded skill staging')
  expect(transactions(cwd)).toEqual([])
  expect(staging(cwd)).toEqual([])

  const added = success(
    cwd,
    'skill',
    'add',
    './review-check',
    '--host',
    'codex',
  )

  expect(added).toContain('install:')
  expect(copy(cwd)).toBe(true)
  expect(run(cwd, 'doctor').code).toBe(0)
})

test('an update interrupted before it records its staging folder keeps the installed copy', () => {
  const cwd = fixture()
  install(cwd)
  const target = join(cwd, '.agents/skills/review-check/SKILL.md')
  const installed = readFileSync(target, 'utf8')
  writeFileSync(join(cwd, 'review-check/SKILL.md'), `${installed}\nUpdated.\n`)

  interrupt(
    cwd,
    'installSkill(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { afterStaging: () => process.exit(75) })',
  )

  expect(staging(cwd)).toHaveLength(1)
  expect(readFileSync(target, 'utf8')).toBe(installed)

  const added = success(
    cwd,
    'skill',
    'add',
    './review-check',
    '--host',
    'codex',
  )

  expect(added).toContain('Cleaned recorded skill staging')
  expect(added).toContain('update:')
  expect(transactions(cwd)).toEqual([])
  expect(staging(cwd)).toEqual([])
  expect(readFileSync(target, 'utf8')).toBe(`${installed}\nUpdated.\n`)
  expect(run(cwd, 'doctor').code).toBe(0)
})

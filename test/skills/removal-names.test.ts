import { join } from 'node:path'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport

const { fixture, homeFixture, localSkill, run, interruptRemoval } =
  skillsSupport

function install(cwd: string) {
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)
}

function copies(cwd: string) {
  return ['.agents', '.claude'].filter((dir) =>
    existsSync(join(cwd, dir, 'skills/review-check')),
  )
}

// A typo must not run another skill's interrupted removal.
test('skill remove of an unknown name leaves other skills alone', () => {
  const cwd = fixture()
  install(cwd)

  interruptRemoval(cwd, 'afterWrite')

  const removals = readdirSync(join(cwd, '.atlas/skill-removals'))
  expect(removals).toHaveLength(1)

  for (const args of [['--dry-run'], []]) {
    const result = run(cwd, 'skill', 'remove', 'review-chek', ...args)
    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)

    expect(result.stdout).toBe(
      'Skill review-chek is not selected in this project. Nothing to remove.\n',
    )

    expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual(removals)
    expect(copies(cwd)).toEqual(['.agents'])
  }

  // Its own name finishes the interrupted removal.
  const rerun = run(cwd, 'skill', 'remove', 'review-check')
  expect(rerun.stdout).toContain('Finished interrupted removal')

  expect(rerun.stdout).toContain(
    'Skill review-check has no selection or lock entry in this project, so its removal is complete.',
  )

  expect(copies(cwd)).toEqual([])
})

// Another skill's journal that recovery would refuse must not stop a typo.
// The second journal names other-skill but the folders of review-check.
test.each([
  ['an unreadable journal', (_: string) => '{}\n'],
  [
    'a journal of another skill',
    (journal: string) =>
      JSON.stringify({ ...JSON.parse(journal), name: 'other-skill' }) + '\n',
  ],
])('skill remove of an unknown name does not read %s', (_, change) => {
  const cwd = fixture()
  install(cwd)
  interruptRemoval(cwd, 'afterJournal')
  const folder = join(cwd, '.atlas/skill-removals')
  const [name] = readdirSync(folder)
  const record = join(folder, name!)
  const text = change(readFileSync(record, 'utf8'))
  writeFileSync(record, text)

  for (const args of [['--dry-run'], []]) {
    const result = run(cwd, 'skill', 'remove', 'review-chek', ...args)
    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)

    expect(result.stdout).toBe(
      'Skill review-chek is not selected in this project. Nothing to remove.\n',
    )

    expect(readFileSync(record, 'utf8')).toBe(text)
    expect(copies(cwd)).toEqual(['.agents'])
  }
})

test('skill remove of an unknown personal skill names the personal profile', () => {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  expect(run(cwd, 'init', ...scope).code).toBe(0)
  const result = run(cwd, 'skill', 'remove', 'missing', ...scope)
  expect(result.code).toBe(0)

  expect(result.stdout).toBe(
    'Skill missing is not selected in your personal profile. Nothing to remove.\n',
  )
})

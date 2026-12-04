import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  diagnosticRow,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'
import { failedRows, syncFailure } from './changed-selected-route/helpers.ts'

const { test } = homesSupport

const { fixture, localSkill, run, selectProjectHosts, success, instructions } =
  skillsSupport

const loadNote =
  'atlas sync changes no skill while a selected skill fails to load or to plan its install.'

function installed() {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')

  return cwd
}

function hideSourceAndCache(cwd: string): () => void {
  const source = join(cwd, 'review-check')
  const aside = join(cwd, 'review-check-aside')
  renameSync(source, aside)
  rmSync(join(cwd, '.atlas/skill-cache'), { recursive: true })

  return () => renameSync(aside, source)
}

function stopRecord(cwd: string): void {
  const folder = join(cwd, '.atlas/skill-transactions')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, '00000000-0000-0000-0000-000000000001.json'), '{}')
}

test.each([
  ['an unchanged copy', false],
  ['a changed route', false],
  ['an unchanged copy', true],
  ['a changed route', true],
] as const)(
  'doctor qualifies blocked retirement for %s (record stops sync: %p)',
  (kind, stopped) => {
    const cwd = installed()
    const copy = join(cwd, '.agents/skills/review-check')

    if (kind === 'a changed route') {
      const moved = join(cwd, 'copy-aside')
      renameSync(copy, moved)
      symlinkSync(moved, copy, 'dir')
    }

    selectProjectHosts(cwd, ['claude'])
    const target = join(cwd, '.claude/skills/review-check')
    mkdirSync(target, { recursive: true })
    writeFileSync(join(target, 'SKILL.md'), `${instructions}Authored.\n`)

    let restore: (() => void) | undefined

    if (stopped) {
      stopRecord(cwd)
    } else {
      restore = hideSourceAndCache(cwd)
    }

    const sync = run(cwd, 'sync')
    expect(sync.code).toBe(1)

    if (stopped) {
      expect(sync.stderr).toContain('Cannot verify skill transaction record')
    } else {
      expect(sync.stderr).toContain('Skill "review-check" did not sync.')
      expect(sync.stderr).toContain('Atlas changed no skill in this run.')
    }

    expect(existsSync(copy)).toBe(true)
    const doctor = run(cwd, 'doctor')
    const changed = kind === 'a changed route'
    const file = changed ? 'SKILL.md' : '.atlas-skill.json'

    const prefix = changed
      ? `The skill is no longer selected for this host route. Atlas found the recorded copy at ${shownPath(realpathSync(join(cwd, 'copy-aside')))}. A link occupies the recorded path ${shownPath(copy)}.`
      : `Skill copy "review-check" is in a folder the skill is no longer selected for. This machine's install record shows that Atlas created it.`

    const effect = changed ? 'drops this record' : 'moves or removes it'
    const unmanaged = `Skill "review-check" did not sync. An unmanaged skill exists at "${shownPath(target)}". Move it aside before installing with Atlas.`

    // The skill's own target stops sync last, just before the retirement.
    const advice = `atlas sync stops at .claude/skills/review-check/SKILL.md first. After you fix it, atlas sync ${effect}. ${loadNote}`

    expect(doctor.code).toBe(1)

    expect(doctor.stdout).toMatch(
      diagnosticRow(
        'warn',
        `.agents/skills/review-check/${file}`,
        `${prefix} ${advice}\n`,
      ),
    )

    if (!stopped) {
      const loadMessage = syncFailure(sync)

      expect(doctor.stdout).toMatch(
        diagnosticRow('fail', 'atlas.skills.json', `${loadMessage}\n`),
      )

      expect(failedRows(doctor.stdout)).toHaveLength(1)
      expect(doctor.stdout).not.toContain('fix that record')

      expect(doctor.stdout).toMatch(
        diagnosticRow(
          'warn',
          '.claude/skills/review-check/SKILL.md',
          `atlas sync stops at atlas.skills.json first. After you fix it, atlas sync stops here. ${unmanaged}\n`,
        ),
      )

      restore!()

      const restoredSync = run(cwd, 'sync')
      const restoredDoctor = run(cwd, 'doctor')

      expect(restoredSync.code).toBe(1)
      expect(restoredDoctor.code).toBe(1)
      expect(syncFailure(restoredSync)).toBe(unmanaged)
      expect(failedRows(restoredDoctor.stdout)).toHaveLength(1)

      expect(restoredDoctor.stdout).toMatch(
        diagnosticRow(
          'fail',
          '.claude/skills/review-check/SKILL.md',
          `${unmanaged}\n`,
        ),
      )
    }
  },
)

test('doctor defers an otherwise possible retirement while a selected skill fails to load', () => {
  const cwd = installed()
  selectProjectHosts(cwd, ['claude'])
  const restore = hideSourceAndCache(cwd)

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)

  const loadMessage = syncFailure(sync)
  expect(loadMessage).toContain('Skill "review-check" did not sync.')
  expect(sync.stderr).toContain('Atlas changed no skill in this run.')
  expect(existsSync(join(cwd, '.agents/skills/review-check'))).toBe(true)

  const doctor = run(cwd, 'doctor')

  expect(doctor.code).toBe(1)
  expect(failedRows(doctor.stdout)).toHaveLength(1)
  expect(doctor.stdout).not.toContain('fix that record')

  expect(doctor.stdout).toMatch(
    diagnosticRow('fail', 'atlas.skills.json', `${loadMessage}\n`),
  )

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      '.agents/skills/review-check/.atlas-skill.json',
      `Skill copy "review-check" is in a folder the skill is no longer selected for. This machine's install record shows that Atlas created it. atlas sync stops at atlas.skills.json first. After you fix it, atlas sync moves or removes it. ${loadNote}\n`,
    ),
  )

  restore()
  expect(run(cwd, 'sync').code).toBe(0)
  expect(existsSync(join(cwd, '.agents/skills/review-check'))).toBe(false)
})

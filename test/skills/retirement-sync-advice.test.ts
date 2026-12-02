import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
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

const { test } = homesSupport

const { fixture, localSkill, run, selectProjectHosts, success, instructions } =
  skillsSupport

const stop = 'atlas sync stops on another record.'

const loadNote =
  'atlas sync changes no skill while a selected skill fails to load or to plan its install.'

function installed() {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')

  return cwd
}

function removeSourceAndCache(cwd: string): void {
  rmSync(join(cwd, 'review-check'), { recursive: true })
  rmSync(join(cwd, '.atlas/skill-cache'), { recursive: true })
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

    if (stopped) {
      stopRecord(cwd)
    } else {
      removeSourceAndCache(cwd)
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
      ? `The skill is no longer selected for the recorded copy at ${shownPath(copy)}.`
      : `Skill copy "review-check" is in a folder the skill is no longer selected for. This machine's install record shows that Atlas created it.`

    const effect = changed ? 'drops this record' : 'moves or removes it'

    const deferred = stopped ? `${stop} After you fix that record, ` : ''
    const advice = `${deferred}atlas sync stops before it ${effect}. Skill "review-check" did not sync. An unmanaged skill exists at "${shownPath(target)}". Move it aside before installing with Atlas. Then run atlas sync. ${loadNote}`

    expect(doctor.stdout).toMatch(
      diagnosticRow(
        'warn',
        `.agents/skills/review-check/${file}`,
        `${prefix} ${advice}\n`,
      ),
    )
  },
)

test('doctor qualifies an otherwise possible retirement while a selected skill fails to load', () => {
  const cwd = installed()
  selectProjectHosts(cwd, ['claude'])
  removeSourceAndCache(cwd)

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain('Skill "review-check" did not sync.')
  expect(sync.stderr).toContain('Atlas changed no skill in this run.')
  expect(existsSync(join(cwd, '.agents/skills/review-check'))).toBe(true)

  const doctor = run(cwd, 'doctor')

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      '.agents/skills/review-check/.atlas-skill.json',
      `Skill copy "review-check" is in a folder the skill is no longer selected for. This machine's install record shows that Atlas created it. atlas sync moves or removes it. ${loadNote}\n`,
    ),
  )
})

import { join } from 'node:path'
import { existsSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, skillsSupport } from '../support/index.ts'

// Doctor says what sync's retirement does with a copy in a folder the skill
// is no longer selected for, because it makes the same checks, including
// that the copy's files match the pin.
const { test } = homesSupport
const { fixture, localSkill, run, selectProjectHosts } = skillsSupport

function success(cwd: string, ...args: string[]) {
  const result = run(cwd, ...args)
  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)

  return result.stdout
}

test.each([
  [
    'after a host change',
    (cwd: string) => {
      success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
      selectProjectHosts(cwd, ['claude'])

      return join(cwd, '.agents/skills/review-check')
    },
  ],
  [
    'after skill remove --host claude while OpenCode keeps the skill',
    (cwd: string) => {
      success(
        cwd,
        'skill',
        'add',
        './review-check',
        '--host',
        'claude',
        '--host',
        'opencode',
      )

      success(cwd, 'skill', 'remove', 'review-check', '--host', 'claude')

      return join(cwd, '.claude/skills/review-check')
    },
  ],
])('doctor says that sync keeps an edited copy it retires %s', (_, setup) => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  const copy = setup(cwd)
  writeFileSync(join(copy, 'notes.md'), 'My work.\n')

  const relative = copy.slice(cwd.length + 1)
  const doctor = success(cwd, 'doctor')

  expect(doctor).toContain(
    `WARN ${relative}/.atlas-skill.json: Skill copy "review-check" is in a folder the skill is no longer selected for. This machine's install record shows that Atlas created it, but atlas sync keeps it because it has local edits. Back it up before you delete it.\nTo delete it, run:\n  rm -r ${copy}`,
  )

  expect(doctor).not.toContain('moves or removes it')

  expect(success(cwd, 'sync')).toContain(
    `Left obsolete skill copy at ${copy} because it has local edits or its ownership could not be verified.\nTo delete it, run:\n  rm -r ${copy}`,
  )

  expect(existsSync(join(copy, 'notes.md'))).toBe(true)
})

// A copy that still matches its pin goes on the next sync, as doctor says.
test('doctor says that sync removes an unchanged copy it retires', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  selectProjectHosts(cwd, ['claude'])
  const copy = join(cwd, '.agents/skills/review-check')

  expect(success(cwd, 'doctor')).toContain(
    `WARN .agents/skills/review-check/.atlas-skill.json: Skill copy "review-check" is in a folder the skill is no longer selected for. This machine's install record shows that Atlas created it, and atlas sync moves or removes it.`,
  )

  expect(success(cwd, 'sync')).toContain(
    `Removed obsolete skill copy at ${copy}.`,
  )

  expect(existsSync(copy)).toBe(false)
})

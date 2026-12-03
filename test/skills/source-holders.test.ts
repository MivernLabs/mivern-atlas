import { join } from 'node:path'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import {
  folderDeleteCommand,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

// A copy can hold the source folder of another selected skill, such as a
// skill added from a folder inside an installed copy. Removal, retirement
// and recovery keep such a copy with the command that deletes it, because
// deleting it deletes that skill's source.
const { test } = homesSupport

const { fixture, localSkill, interrupt, instructions, selectProjectHosts } =
  skillsSupport

const { expectNoOutput, success, successWithWarnings } = skillsSupport

// review-check installed for codex with a nested skill folder in it, and
// with add, nested-check added from that folder inside the copy.
function nestedSource(add = true) {
  const cwd = fixture()
  const nested = join(localSkill(cwd), 'nested')
  mkdirSync(nested)

  writeFileSync(
    join(nested, 'SKILL.md'),
    instructions.replace('name: review-check', 'name: nested-check'),
  )

  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  const copy = join(cwd, '.agents/skills/review-check')

  if (add)
    success(
      cwd,
      'skill',
      'add',
      './.agents/skills/review-check/nested',
      '--host',
      'codex',
    )

  return { cwd, copy, source: join(copy, 'nested/SKILL.md') }
}

const advice = (copy: string) =>
  `\nTo delete it, run:\n  ${folderDeleteCommand(copy)}`

const reason = 'it is or holds the source folder of another skill'

test('sync retirement after a host change keeps a copy that holds another skill source', () => {
  const { cwd, copy, source } = nestedSource()
  selectProjectHosts(cwd, ['claude'])

  expect(successWithWarnings(cwd, 'sync').stderr).toContain(
    `Left recorded skill copy at ${shownPath(copy)} because ${reason}.${advice(copy)}`,
  )

  expect(existsSync(source)).toBe(true)
  success(cwd, 'sync')
  expect(existsSync(source)).toBe(true)
})

test('skill remove keeps a copy that holds another skill source', () => {
  const { cwd, copy, source } = nestedSource()

  expect(
    successWithWarnings(cwd, 'skill', 'remove', 'review-check').stderr,
  ).toContain(
    `Kept skill copy at ${shownPath(copy)} because ${reason}. Removed the .atlas-skill.json file that Atlas added to it.${advice(copy)}`,
  )

  expect(existsSync(source)).toBe(true)
  success(cwd, 'sync')
  expect(existsSync(source)).toBe(true)
})

test('skill remove leaves the edited marker of a copy holding another skill source', () => {
  const { cwd, copy, source } = nestedSource()
  const marker = join(copy, '.atlas-skill.json')
  const edited = ' ' + readFileSync(marker, 'utf8')
  writeFileSync(marker, edited)

  const removed = successWithWarnings(cwd, 'skill', 'remove', 'review-check')

  expect(removed.stderr).toContain(
    `Kept skill copy at ${shownPath(copy)} because ${reason}. Left its .atlas-skill.json file because it differs from the file Atlas writes for this copy.${advice(copy)}`,
  )

  expect(readFileSync(marker, 'utf8')).toBe(edited)
  expect(existsSync(source)).toBe(true)
})

// The user restores the selection after a removal stopped before it moved
// the copy. codex reads the copy again, so recovery keeps its marker and
// sync keeps managing it.
test('recovery keeps the marker of a copy that a selected host reads again', () => {
  const { cwd, copy, source } = nestedSource(false)

  const saved = ['atlas.skills.json', 'atlas.skills.lock.json'].map(
    (name) => [name, readFileSync(join(cwd, name))] as const,
  )

  interrupt(
    cwd,
    'removeSkill(process.cwd(), "review-check", { scope: "project" }, { afterWrite: () => process.exit(75) })',
  )

  for (const [name, bytes] of saved) writeFileSync(join(cwd, name), bytes)

  const added = successWithWarnings(
    cwd,
    'skill',
    'add',
    './.agents/skills/review-check/nested',
    '--host',
    'codex',
  )

  expect(added.stderr).toContain(
    `Kept skill copy at ${shownPath(copy)} from an interrupted removal because other selected hosts read it.`,
  )

  expectNoOutput(added, 'Removed the .atlas-skill.json')
  expect(existsSync(join(copy, '.atlas-skill.json'))).toBe(true)
  expect(success(cwd, 'sync').stdout).toContain(`current: ${shownPath(copy)}`)
  expect(existsSync(source)).toBe(true)
})

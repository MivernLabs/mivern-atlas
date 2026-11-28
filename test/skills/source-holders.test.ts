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

const {
  fixture,
  localSkill,
  run,
  interrupt,
  instructions,
  selectProjectHosts,
} = skillsSupport

function success(cwd: string, ...args: string[]) {
  const result = run(cwd, ...args)
  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)

  return result.stdout
}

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

  expect(success(cwd, 'sync')).toContain(
    `Left recorded skill copy at ${shownPath(copy)} because ${reason}.${advice(copy)}`,
  )

  expect(existsSync(source)).toBe(true)
  success(cwd, 'sync')
  expect(existsSync(source)).toBe(true)
})

test('skill remove keeps a copy that holds another skill source', () => {
  const { cwd, copy, source } = nestedSource()

  expect(success(cwd, 'skill', 'remove', 'review-check')).toContain(
    `Kept skill copy at ${shownPath(copy)} because ${reason}. Removed the .atlas-skill.json file that Atlas added to it.${advice(copy)}`,
  )

  expect(existsSync(source)).toBe(true)
  success(cwd, 'sync')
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

  const added = success(
    cwd,
    'skill',
    'add',
    './.agents/skills/review-check/nested',
    '--host',
    'codex',
  )

  expect(added).toContain(
    `Kept skill copy at ${shownPath(copy)} from an interrupted removal because other selected hosts read it.`,
  )

  expect(added).not.toContain('Removed the .atlas-skill.json')
  expect(existsSync(join(copy, '.atlas-skill.json'))).toBe(true)
  expect(success(cwd, 'sync')).toContain(`current: ${shownPath(copy)}`)
  expect(existsSync(source)).toBe(true)
})

// A lock restored from version control can lack the pin of a selected skill.
// Atlas then finds a local source from the selection's request.
test('skill remove keeps a copy that holds the source of a selected skill without a pin', () => {
  const cwd = fixture()
  const nested = join(localSkill(cwd), 'nested')
  mkdirSync(nested)

  writeFileSync(
    join(nested, 'SKILL.md'),
    instructions.replace('name: review-check', 'name: nested-check'),
  )

  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  const lock = join(cwd, 'atlas.skills.lock.json')
  const older = readFileSync(lock)
  const copy = join(cwd, '.agents/skills/review-check')

  success(
    cwd,
    'skill',
    'add',
    './.agents/skills/review-check/nested',
    '--host',
    'codex',
  )

  writeFileSync(lock, older)

  expect(success(cwd, 'skill', 'remove', 'review-check')).toContain(
    `Kept skill copy at ${shownPath(copy)} because ${reason}.`,
  )

  expect(existsSync(join(copy, 'nested/SKILL.md'))).toBe(true)
})

// A sourced pack skill without a pin reads a catalog folder that Atlas finds
// from the manifest. A copy that holds that folder may hold the skill's
// source, so removal keeps it.
test('skill remove keeps a copy that holds the catalog of a selected pack skill without a pin', () => {
  const cwd = fixture()
  const catalog = join(localSkill(cwd), 'catalog')

  mkdirSync(join(catalog, 'notes/skills/notes-check'), { recursive: true })

  writeFileSync(
    join(catalog, 'notes/1.0.0.json'),
    '{"schema":1,"name":"notes","version":"1.0.0","resources":[{"kind":"skill","path":"skills/notes-check"}]}',
  )

  writeFileSync(
    join(catalog, 'notes/skills/notes-check/SKILL.md'),
    instructions.replace('name: review-check', 'name: notes-check'),
  )

  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  const lock = join(cwd, 'atlas.skills.lock.json')
  const older = readFileSync(lock)
  const copy = join(cwd, '.agents/skills/review-check')
  const manifest = JSON.parse(readFileSync(join(cwd, 'atlas.json'), 'utf8'))

  writeFileSync(
    join(cwd, 'atlas.json'),
    JSON.stringify({
      ...manifest,
      sources: { team: './.agents/skills/review-check/catalog' },
    }),
  )

  success(cwd, 'skill', 'add', 'team/notes@1.0.0', '--host', 'codex')
  writeFileSync(lock, older)

  expect(success(cwd, 'skill', 'remove', 'review-check')).toContain(
    `Kept skill copy at ${shownPath(copy)} because it may hold the source folder of another selected skill that the lock does not pin. Removed the .atlas-skill.json file that Atlas added to it.${advice(copy)}`,
  )

  expect(existsSync(join(copy, 'catalog/notes/1.0.0.json'))).toBe(true)
})

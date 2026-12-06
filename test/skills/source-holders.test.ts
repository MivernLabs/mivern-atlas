// A copy can hold the source folder of another selected skill, such as a
// skill added from a folder inside an installed copy. Removal, retirement
// and recovery keep such a copy without a delete command and tell the user
// to leave it in place, because deleting it deletes that skill's source.

import { join, relative } from 'node:path'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, shownPath, skillsSupport } from '../support/index.ts'
import { checkoutCommands } from '../support/checkout.ts'
import { put } from '../support/personal-profile.ts'
import {
  expectNoDeleteAdvice,
  nestedSource,
  sourceNote,
} from '../support/source-routes.ts'

const { test } = homesSupport

const {
  expectNoOutput,
  instructions,
  interrupt,
  run,
  selectProjectHosts,
  success,
  successWithWarnings,
} = skillsSupport

test('skill update keeps a copy that holds a source loaded later in the batch', () => {
  const catalog = skillsSupport.fixture()
  const pack = join(catalog, 'tools')
  const cwd = join(pack, 'project')
  const copy = join(cwd, '.agents/skills/review-check')
  const { run, success } = checkoutCommands()

  const nested = instructions.replace(
    'name: review-check',
    'name: nested-check',
  )

  const publish = (version: string, path: string) => {
    put(
      join(pack, `${version}.json`),
      JSON.stringify({
        schema: 1,
        name: 'tools',
        version,
        resources: [
          { kind: 'instructions', path: 'rules.md' },
          { kind: 'skill', path },
        ],
      }),
    )
  }

  put(join(pack, 'rules.md'), '# Rules\n')
  put(join(pack, 'original/nested/SKILL.md'), nested)
  publish('1.0.0', 'original/nested')
  put(join(cwd, 'review-check/SKILL.md'), instructions)
  put(join(cwd, 'review-check/nested/SKILL.md'), nested + '\nUpdated.\n')
  success(cwd, 'init')
  success(cwd, 'source', 'add', 'team', '../..')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  success(cwd, 'skill', 'add', 'team/tools@1.0.0', '--host', 'codex')
  publish('1.1.0', 'project/.agents/skills/review-check/nested')
  writeFileSync(join(copy, 'SKILL.md'), instructions.replaceAll('\n', '\r\n'))

  const result = run(cwd, 'skill', 'update', 'review-check', 'nested-check')

  expect(result.code).toBe(1)
  expect(result.output).toContain('differs from its lock only in line endings.')
  expect(result.output).toContain(sourceNote)
  expect(result.output).toContain('No update attempted for nested-check.')
  expect(result.output).not.toMatch(/rm -r|Remove-Item|Get-Item -LiteralPath/)
})

test('sync retirement and doctor after a host change keep a copy that holds another skill source without a delete command', () => {
  const { cwd, copy, source } = nestedSource()
  selectProjectHosts(cwd, ['claude'])

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(0)
  expect(doctor.stdout).toContain(sourceNote)
  expectNoDeleteAdvice(doctor)

  const preview = successWithWarnings(cwd, 'sync', '--dry-run')

  expect(preview.stderr).toContain(
    `Would leave skill copy at ${shownPath(copy)}. ${sourceNote}`,
  )

  expectNoDeleteAdvice(preview)

  const synced = successWithWarnings(cwd, 'sync')

  expect(synced.stderr).toContain(
    `Left skill copy at ${shownPath(copy)}. ${sourceNote}`,
  )

  expectNoDeleteAdvice(synced)

  expect(existsSync(source)).toBe(true)
  success(cwd, 'sync')
  expect(existsSync(source)).toBe(true)
})

test('doctor names the old copy in blocked retirement advice for a known selected skill source', () => {
  const { cwd } = nestedSource()
  selectProjectHosts(cwd, ['claude'])
  const target = join(cwd, '.claude/skills/review-check')
  mkdirSync(target, { recursive: true })
  writeFileSync(join(target, 'SKILL.md'), instructions)

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    `An unmanaged skill exists at "${shownPath(target)}". Move it aside before installing with Atlas.`,
  )

  expect(doctor.stdout).toContain(
    'atlas sync stops at .claude/skills/review-check/SKILL.md first. After you fix it, atlas sync checks the old copy. The old copy holds the source of the selected skill "nested-check". Leave the old copy in place.',
  )

  expectNoDeleteAdvice(doctor)
})

test('skill remove keeps a copy that holds another skill source without a delete command', () => {
  const { cwd, copy, source } = nestedSource()

  const preview = successWithWarnings(
    cwd,
    'skill',
    'remove',
    'review-check',
    '--dry-run',
  )

  expect(preview.stderr).toContain(
    `Would keep skill copy at ${shownPath(copy)}. Would remove the .atlas-skill.json file that Atlas added to it. ${sourceNote}`,
  )

  expectNoDeleteAdvice(preview)

  const removed = successWithWarnings(cwd, 'skill', 'remove', 'review-check')

  expect(removed.stderr).toContain(
    `Kept skill copy at ${shownPath(copy)}. Removed the .atlas-skill.json file that Atlas added to it. ${sourceNote}`,
  )

  expectNoDeleteAdvice(removed)

  expect(existsSync(source)).toBe(true)
  success(cwd, 'sync')
  expect(existsSync(source)).toBe(true)
})

test('skill remove leaves the edited marker of a copy holding another skill source without a delete command', () => {
  const { cwd, copy, source } = nestedSource()
  const marker = join(copy, '.atlas-skill.json')
  const edited = ' ' + readFileSync(marker, 'utf8')
  writeFileSync(marker, edited)

  const removed = successWithWarnings(cwd, 'skill', 'remove', 'review-check')

  expect(removed.stderr).toContain(
    `Kept skill copy at ${shownPath(copy)}. Left its .atlas-skill.json file because it differs from the file Atlas writes for this copy. ${sourceNote}`,
  )

  expectNoDeleteAdvice(removed)
  expect(readFileSync(marker, 'utf8')).toBe(edited)
  expect(existsSync(source)).toBe(true)
})

test('skill remove names every selected skill whose source lies in the kept copy', () => {
  const { cwd, copy } = nestedSource()
  const extra = join(copy, 'second')
  mkdirSync(extra)

  writeFileSync(
    join(extra, 'SKILL.md'),
    instructions.replace('name: review-check', 'name: second-check'),
  )

  success(
    cwd,
    'skill',
    'add',
    './.agents/skills/review-check/second',
    '--host',
    'codex',
  )

  const removed = successWithWarnings(cwd, 'skill', 'remove', 'review-check')

  expect(removed.stderr).toContain(
    'This folder holds the source of the selected skills "nested-check" and "second-check". Leave it in place.',
  )

  expectNoDeleteAdvice(removed)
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

  expect(success(cwd, 'sync').stdout).toContain(
    `current: ${relative(cwd, copy).replaceAll('\\', '/')}`,
  )

  expect(existsSync(source)).toBe(true)
})

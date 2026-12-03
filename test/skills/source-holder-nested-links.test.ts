import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, shownPath, skillsSupport } from '../support/index.ts'
import {
  expectNoDeleteAdvice,
  nestedSource,
  sourceNote,
} from '../support/source-routes.ts'

const { test } = homesSupport

const { instructions, run, selectProjectHosts, success, successWithWarnings } =
  skillsSupport

test('doctor, sync and skill remove protect a retiring symlink referenced inside another link target', () => {
  const setup = () => {
    const { cwd, copy } = nestedSource(false)
    const moved = join(cwd, 'moved-review-check')
    renameSync(copy, moved)
    symlinkSync(moved, copy, 'dir')
    symlinkSync(copy, join(cwd, 'b-src'), 'dir')
    success(cwd, 'skill', 'add', './b-src/nested', '--host', 'codex')
    selectProjectHosts(cwd, ['claude'])

    return { cwd, copy }
  }

  const retire = setup()

  const doctor = run(retire.cwd, 'doctor')
  expect(doctor.code).toBe(0)
  expect(doctor.stdout).toContain(sourceNote)
  expectNoDeleteAdvice(doctor)

  const preview = successWithWarnings(retire.cwd, 'sync', '--dry-run')

  expect(preview.stderr).toContain(
    `Would leave skill copy at ${shownPath(retire.copy)}. ${sourceNote}`,
  )

  expectNoDeleteAdvice(preview)

  const synced = successWithWarnings(retire.cwd, 'sync')

  expect(synced.stderr).toContain(
    `Left skill copy at ${shownPath(retire.copy)}. ${sourceNote}`,
  )

  expectNoDeleteAdvice(synced)

  const remove = setup()

  const removed = successWithWarnings(
    remove.cwd,
    'skill',
    'remove',
    'review-check',
  )

  expect(removed.stderr).toContain(
    `Kept skill copy at ${shownPath(remove.copy)}. ${sourceNote}`,
  )

  expectNoDeleteAdvice(removed)
})

test('doctor, sync and skill remove protect a kept copy holding an inner link referenced by another link target', () => {
  const setup = () => {
    const { cwd, copy } = nestedSource(false)
    const externalParent = join(cwd, 'external-parent')
    const external = join(externalParent, 'external')
    mkdirSync(external, { recursive: true })

    writeFileSync(
      join(external, 'SKILL.md'),
      instructions.replace('name: review-check', 'name: external-check'),
    )

    const inner = join(copy, 'inner')
    symlinkSync(externalParent, inner, 'dir')
    symlinkSync(inner, join(cwd, 'outer-link'), 'dir')
    success(cwd, 'skill', 'add', './outer-link/external', '--host', 'codex')

    return { cwd, copy }
  }

  const expectedNote =
    'This folder holds the source of the selected skill "external-check". Leave it in place.'

  const retire = setup()
  selectProjectHosts(retire.cwd, ['claude'])

  const doctor = run(retire.cwd, 'doctor')
  expect(doctor.code).toBe(0)
  expect(doctor.stdout).toContain(expectedNote)
  expectNoDeleteAdvice(doctor)

  const preview = successWithWarnings(retire.cwd, 'sync', '--dry-run')

  expect(preview.stderr).toContain(
    `Would leave skill copy at ${shownPath(retire.copy)}. ${expectedNote}`,
  )

  expectNoDeleteAdvice(preview)

  const synced = successWithWarnings(retire.cwd, 'sync')

  expect(synced.stderr).toContain(
    `Left skill copy at ${shownPath(retire.copy)}. ${expectedNote}`,
  )

  expectNoDeleteAdvice(synced)

  const remove = setup()

  const removed = successWithWarnings(
    remove.cwd,
    'skill',
    'remove',
    'review-check',
  )

  expect(removed.stderr).toContain(
    `Kept skill copy at ${shownPath(remove.copy)}. Removed the .atlas-skill.json file that Atlas added to it. ${expectedNote}`,
  )

  expectNoDeleteAdvice(removed)

  expect(existsSync(join(remove.cwd, 'outer-link/external/SKILL.md'))).toBe(
    true,
  )
})

test('doctor, sync and skill remove protect a link reached after revisiting an ancestor link', () => {
  const setup = () => {
    const { cwd, copy } = nestedSource(false)
    const ext = join(cwd, 'ext')
    const extSkill = join(ext, 'ext-skill')
    mkdirSync(extSkill, { recursive: true })

    writeFileSync(
      join(extSkill, 'SKILL.md'),
      instructions.replace('name: review-check', 'name: ext-check'),
    )

    symlinkSync(cwd, join(cwd, 'up'), 'dir')
    renameSync(copy, join(cwd, 'review-copy-aside'))
    symlinkSync(ext, copy, 'dir')

    success(
      cwd,
      'skill',
      'add',
      './up/up/.agents/skills/review-check/ext-skill',
      '--host',
      'codex',
    )

    selectProjectHosts(cwd, ['claude'])

    return { cwd, copy }
  }

  const expectedNote =
    'This folder holds the source of the selected skill "ext-check". Leave it in place.'

  const retire = setup()

  const doctor = run(retire.cwd, 'doctor')
  expect(doctor.code).toBe(0)
  expect(doctor.stdout).toContain(expectedNote)
  expectNoDeleteAdvice(doctor)

  const preview = successWithWarnings(retire.cwd, 'sync', '--dry-run')

  expect(preview.stderr).toContain(
    `Would leave skill copy at ${shownPath(retire.copy)}. ${expectedNote}`,
  )

  expectNoDeleteAdvice(preview)

  const synced = successWithWarnings(retire.cwd, 'sync')

  expect(synced.stderr).toContain(
    `Left skill copy at ${shownPath(retire.copy)}. ${expectedNote}`,
  )

  expectNoDeleteAdvice(synced)

  const remove = setup()

  const removed = successWithWarnings(
    remove.cwd,
    'skill',
    'remove',
    'review-check',
  )

  expect(removed.stderr).toContain(
    `Kept skill copy at ${shownPath(remove.copy)}. ${expectedNote}`,
  )

  expectNoDeleteAdvice(removed)
})

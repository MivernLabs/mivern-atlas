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
  homesSupport,
  linkDeleteCommand,
  shownPath,
  skillsSupport,
} from '../support/index.ts'
import {
  expectNoDeleteAdvice,
  nestedSource,
  sourceNote,
} from '../support/source-routes.ts'

const { test } = homesSupport

const {
  expectNoOutput,
  instructions,
  run,
  selectProjectHosts,
  success,
  successWithWarnings,
} = skillsSupport

test('doctor, sync and skill remove protect a retiring symlink used by another selected skill route', () => {
  const setup = () => {
    const { cwd, copy, source } = nestedSource()
    const moved = join(cwd, 'moved-review-check')
    renameSync(copy, moved)
    symlinkSync(moved, copy, 'dir')
    selectProjectHosts(cwd, ['claude'])

    return { cwd, copy, source }
  }

  const retire = setup()

  const doctor = run(retire.cwd, 'doctor')
  expect(doctor.code).toBe(0)
  expect(doctor.stdout).toContain(sourceNote)
  expectNoDeleteAdvice(doctor)

  const synced = successWithWarnings(retire.cwd, 'sync')

  expect(synced.stderr).toContain(
    `Left skill copy at ${shownPath(retire.copy)}. ${sourceNote}`,
  )

  expectNoDeleteAdvice(synced)
  expect(existsSync(retire.source)).toBe(true)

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
  expect(existsSync(remove.source)).toBe(true)
})

test('doctor and sync keep the link delete command for a retiring link to the skill own source', () => {
  const { cwd, copy } = nestedSource(false)
  renameSync(copy, join(cwd, 'review-copy-aside'))
  symlinkSync(join(cwd, 'review-check'), copy, 'dir')
  selectProjectHosts(cwd, ['claude'])

  const linkAdvice = `To delete the link, run:\n  ${linkDeleteCommand(copy)}`

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(0)
  expect(doctor.stdout).toContain('its recorded route changed')
  expect(doctor.stdout).toContain(linkAdvice)

  const synced = successWithWarnings(cwd, 'sync')
  expect(synced.stderr).toContain('its recorded route changed')
  expect(synced.stderr).toContain(linkAdvice)

  rmSync(copy)
  expect(existsSync(join(cwd, 'review-check/SKILL.md'))).toBe(true)
  expect(run(cwd, 'sync').code).toBe(0)
})

test('doctor, sync and skill remove keep the link delete command for an independent link to a selected source', () => {
  const setup = () => {
    const { cwd, copy } = nestedSource(false)
    const external = join(cwd, 'external')
    mkdirSync(external)

    writeFileSync(
      join(external, 'SKILL.md'),
      instructions.replace('name: review-check', 'name: external-check'),
    )

    success(cwd, 'skill', 'add', './external', '--host', 'codex')
    renameSync(copy, join(cwd, 'review-copy-aside'))
    symlinkSync(external, copy, 'dir')
    selectProjectHosts(cwd, ['claude'])

    return {
      cwd,
      copy,
      external,
      linkAdvice: `To delete the link, run:\n  ${linkDeleteCommand(copy)}`,
    }
  }

  const retire = setup()

  const doctor = run(retire.cwd, 'doctor')
  expect(doctor.code).toBe(0)
  expect(doctor.stdout).toContain('its recorded route changed')
  expect(doctor.stdout).toContain(retire.linkAdvice)
  expectNoOutput(doctor, 'holds the source of the selected skill')

  const synced = successWithWarnings(retire.cwd, 'sync')
  expect(synced.stderr).toContain('its recorded route changed')
  expect(synced.stderr).toContain(retire.linkAdvice)
  expectNoOutput(synced, 'holds the source of the selected skill')

  rmSync(retire.copy)
  expect(existsSync(join(retire.external, 'SKILL.md'))).toBe(true)
  expect(run(retire.cwd, 'sync').code).toBe(0)

  const remove = setup()

  const removed = successWithWarnings(
    remove.cwd,
    'skill',
    'remove',
    'review-check',
  )

  expect(removed.stderr).toContain(remove.linkAdvice)
  expectNoOutput(removed, 'holds the source of the selected skill')
})

test('doctor, sync and skill remove protect a kept copy holding a link used by another selected skill route', () => {
  const setup = () => {
    const { cwd, copy } = nestedSource(false)
    const externalParent = join(cwd, 'external-parent')
    const external = join(externalParent, 'external')
    mkdirSync(external, { recursive: true })

    writeFileSync(
      join(external, 'SKILL.md'),
      instructions.replace('name: review-check', 'name: external-check'),
    )

    symlinkSync(externalParent, join(copy, 'outer'), 'dir')

    success(
      cwd,
      'skill',
      'add',
      './.agents/skills/review-check/outer/external',
      '--host',
      'codex',
    )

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
  expect(existsSync(join(remove.copy, 'outer/external/SKILL.md'))).toBe(true)
  expect(run(remove.cwd, 'sync').code).toBe(0)
})

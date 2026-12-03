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
  folderDeleteCommand,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'
import { expectNoDeleteAdvice, extNote } from '../support/source-routes.ts'
import { walkRouteLinks } from '../../src/skills/route-links.ts'

const { test } = homesSupport

const {
  expectNoOutput,
  fixture,
  instructions,
  localSkill,
  run,
  selectProjectHosts,
  success,
  successWithWarnings,
} = skillsSupport

test('an unrelated leftover beside a growing link loop keeps its delete command', () => {
  const setup = () => {
    const cwd = fixture()
    localSkill(cwd)
    const other = join(cwd, 'other-source')
    mkdirSync(other)

    writeFileSync(
      join(other, 'SKILL.md'),
      instructions.replace('name: review-check', 'name: other-check'),
    )

    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    success(cwd, 'skill', 'add', './other-source', '--host', 'codex')

    const copy = join(cwd, '.agents/skills/review-check')
    renameSync(other, join(cwd, 'other-aside'))
    symlinkSync('other-source/sub', other, 'dir')

    return {
      cwd,
      copy,
      deleteStep: `To delete it, run:\n  ${folderDeleteCommand(copy)}`,
    }
  }

  const retire = setup()
  writeFileSync(join(retire.copy, 'extra.md'), 'Local note.\n')
  selectProjectHosts(retire.cwd, ['claude'])

  const doctor = run(retire.cwd, 'doctor')
  expect(doctor.code).toBe(0)
  expect(doctor.stdout).toContain(retire.deleteStep)
  expectNoOutput(doctor, 'other-check')

  const synced = successWithWarnings(retire.cwd, 'sync')
  expect(synced.stderr).toContain(retire.deleteStep)
  expectNoOutput(synced, 'source of the selected skill')

  const remove = setup()
  rmSync(join(remove.cwd, '.atlas/skill-installs.json'))

  const removed = successWithWarnings(
    remove.cwd,
    'skill',
    'remove',
    'review-check',
  )

  expect(removed.stderr).toContain(remove.deleteStep)
  expectNoOutput(removed, 'other-check')
})

test('an unresolved route walk uses uncertain may-hold wording and withholds delete commands', () => {
  const cwd = fixture()
  localSkill(cwd)
  const other = join(cwd, 'other-source')
  mkdirSync(other)

  writeFileSync(
    join(other, 'SKILL.md'),
    instructions.replace('name: review-check', 'name: other-check'),
  )

  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  success(cwd, 'skill', 'add', './other-source', '--host', 'codex')

  const copy = join(cwd, '.agents/skills/review-check')
  writeFileSync(join(copy, 'extra.md'), 'Local note.\n')

  const aside = join(cwd, 'other-aside')
  renameSync(other, aside)

  const chainDir = join(cwd, 'chain')
  mkdirSync(chainDir)
  symlinkSync(aside, join(chainDir, 'l41'), 'dir')

  for (let index = 40; index >= 0; index--) {
    symlinkSync(
      join(chainDir, `l${index + 1}`),
      join(chainDir, `l${index}`),
      'dir',
    )
  }

  symlinkSync(join(chainDir, 'l0'), other, 'dir')
  selectProjectHosts(cwd, ['claude'])

  const uncertainNote =
    'This folder may hold the source of the selected skill "other-check". Leave it in place.'

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(0)
  expect(doctor.stdout).toContain(uncertainNote)
  expectNoOutput(doctor, 'This folder holds the source')
  expectNoDeleteAdvice(doctor)

  const removed = successWithWarnings(cwd, 'skill', 'remove', 'review-check')
  expect(removed.stderr).toContain(uncertainNote)
  expectNoOutput(removed, 'This folder holds the source')
  expectNoDeleteAdvice(removed)
})

test('doctor, sync and skill remove protect a copy whose route revisits a link with matching trailing segments', () => {
  const setup = () => {
    const cwd = fixture()
    localSkill(cwd)
    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    const copy = join(cwd, '.agents/skills/review-check')
    const ext = join(copy, 'shared/via/ext')
    mkdirSync(ext, { recursive: true })

    writeFileSync(
      join(ext, 'SKILL.md'),
      instructions.replace('name: review-check', 'name: ext-check'),
    )

    symlinkSync('.agents/skills/review-check', join(cwd, 'current'), 'dir')
    symlinkSync(join(cwd, 'current/shared/via'), join(copy, 'via'), 'dir')
    success(cwd, 'skill', 'add', './current/via/ext', '--host', 'codex')

    return { cwd, copy }
  }

  const retire = setup()
  selectProjectHosts(retire.cwd, ['claude'])

  const doctor = run(retire.cwd, 'doctor')
  expect(doctor.code).toBe(0)
  expect(doctor.stdout).toContain(extNote)
  expectNoDeleteAdvice(doctor)

  const synced = successWithWarnings(retire.cwd, 'sync')
  expect(synced.stderr).toContain(extNote)
  expectNoDeleteAdvice(synced)
  expect(existsSync(retire.copy)).toBe(true)

  const remove = setup()

  const removed = successWithWarnings(
    remove.cwd,
    'skill',
    'remove',
    'review-check',
  )

  expect(removed.stderr).toContain(extNote)
  expectNoDeleteAdvice(removed)
  expect(existsSync(remove.copy)).toBe(true)
})

test.skipIf(process.platform === 'win32')(
  'doctor, sync and skill remove protect an owned copy climbed out of by a link that the route revisits',
  () => {
    const setup = () => {
      const cwd = fixture()
      localSkill(cwd)
      success(cwd, 'init')
      success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
      const copy = join(cwd, '.agents/skills/review-check')
      const realSkill = join(cwd, 'box/skills/ext/real-skill')
      mkdirSync(realSkill, { recursive: true })

      writeFileSync(
        join(realSkill, 'SKILL.md'),
        instructions.replace('name: review-check', 'name: ext-check'),
      )

      symlinkSync(
        '.agents/skills/review-check/../../../box',
        join(cwd, 'L'),
        'dir',
      )

      symlinkSync('../L/skills/ext', join(cwd, 'box/ext'), 'dir')
      success(cwd, 'skill', 'add', './L/ext/real-skill', '--host', 'codex')

      return { cwd, copy }
    }

    const retire = setup()
    selectProjectHosts(retire.cwd, ['claude'])

    const doctor = run(retire.cwd, 'doctor')
    expect(doctor.code).toBe(0)
    expect(doctor.stdout).toContain(extNote)
    expectNoOutput(doctor, 'moves or removes it')
    expectNoDeleteAdvice(doctor)

    const synced = successWithWarnings(retire.cwd, 'sync')

    expect(synced.stderr).toContain(
      `Left skill copy at ${shownPath(retire.copy)}. ${extNote}`,
    )

    expectNoDeleteAdvice(synced)
    expect(existsSync(retire.copy)).toBe(true)

    const remove = setup()

    const removed = successWithWarnings(
      remove.cwd,
      'skill',
      'remove',
      'review-check',
    )

    expect(removed.stderr).toContain(
      `Kept skill copy at ${shownPath(remove.copy)}. Removed the .atlas-skill.json file that Atlas added to it. ${extNote}`,
    )

    expectNoDeleteAdvice(removed)
    expect(existsSync(remove.copy)).toBe(true)
    expect(existsSync(join(remove.cwd, 'L/ext/real-skill/SKILL.md'))).toBe(true)
  },
)

test('walkRouteLinks distinguishes true cycles from finite link revisits', () => {
  const cwd = fixture()

  symlinkSync('exact', join(cwd, 'exact'), 'dir')
  expect(walkRouteLinks(join(cwd, 'exact/skill')).cycle).toBe(true)

  symlinkSync('grow/sub', join(cwd, 'grow'), 'dir')
  expect(walkRouteLinks(join(cwd, 'grow/skill')).cycle).toBe(true)

  symlinkSync('b/x', join(cwd, 'a'), 'dir')
  symlinkSync('a/y', join(cwd, 'b'), 'dir')
  expect(walkRouteLinks(join(cwd, 'a/skill')).cycle).toBe(true)

  if (process.platform !== 'win32') {
    symlinkSync('dotdot/..', join(cwd, 'dotdot'), 'dir')
    expect(walkRouteLinks(join(cwd, 'dotdot/skill')).cycle).toBe(true)
  }

  mkdirSync(join(cwd, 'v2/shared/skill'), { recursive: true })
  symlinkSync('v2', join(cwd, 'current'), 'dir')
  symlinkSync(join(cwd, 'current/shared/skill'), join(cwd, 'v2/skill'), 'dir')

  const revisit = walkRouteLinks(join(cwd, 'current/skill'))
  expect(revisit.cycle).toBe(false)
  expect(revisit.unresolved).toBe(false)
  expect(revisit.target).toBe(join(cwd, 'v2/shared/skill'))
})

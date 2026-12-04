import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  homesSupport,
  shownPath,
  skillsSupport,
  withoutAccess,
} from '../support/index.ts'
import {
  climbOutSetup,
  expectNoDeleteAdvice,
  extNote,
} from '../support/source-routes.ts'

const { test } = homesSupport

const {
  expectNoOutput,
  fixture,
  instructions,
  interrupt,
  localSkill,
  run,
  selectProjectHosts,
  success,
  successWithWarnings,
} = skillsSupport

test.skipIf(process.platform === 'win32')(
  'doctor, sync and skill remove protect an owned copy that another skill route climbs out of with ..',
  () => {
    const retire = climbOutSetup()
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

    rmSync(join(retire.cwd, '.atlas/skill-cache'), {
      recursive: true,
      force: true,
    })

    expect(run(retire.cwd, 'sync').code).toBe(0)

    const remove = climbOutSetup()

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
    expect(existsSync(join(remove.cwd, 'b-src/ext/SKILL.md'))).toBe(true)
  },
)

test.skipIf(process.platform === 'win32')(
  'doctor, sync and skill remove protect a kept edited copy and unselected leftover that another skill route climbs out of',
  () => {
    const edited = climbOutSetup()
    writeFileSync(join(edited.copy, 'extra.md'), 'Local note.\n')
    selectProjectHosts(edited.cwd, ['claude'])

    const doctorEdited = run(edited.cwd, 'doctor')
    expect(doctorEdited.code).toBe(0)
    expect(doctorEdited.stdout).toContain(extNote)
    expectNoDeleteAdvice(doctorEdited)

    const syncedEdited = successWithWarnings(edited.cwd, 'sync')

    expect(syncedEdited.stderr).toContain(
      `Left skill copy at ${shownPath(edited.copy)}. ${extNote}`,
    )

    expectNoDeleteAdvice(syncedEdited)

    const removedEdited = successWithWarnings(
      edited.cwd,
      'skill',
      'remove',
      'review-check',
    )

    expectNoDeleteAdvice(removedEdited)
    expect(existsSync(join(edited.copy, 'extra.md'))).toBe(true)

    const leftover = climbOutSetup()
    const selectionsPath = join(leftover.cwd, 'atlas.skills.json')
    const selections = JSON.parse(readFileSync(selectionsPath, 'utf8'))
    delete selections.skills['review-check']
    writeFileSync(selectionsPath, JSON.stringify(selections))

    const doctorLeftover = run(leftover.cwd, 'doctor')
    expect(doctorLeftover.code).toBe(0)
    expect(doctorLeftover.stdout).toContain(extNote)
    expectNoDeleteAdvice(doctorLeftover)
  },
)

test.skipIf(process.platform === 'win32')(
  'skill add recovery protects an unmoved copy that the loaded skill route climbs out of with ..',
  () => {
    const { cwd, copy } = climbOutSetup({ add: false })

    interrupt(
      cwd,
      'removeSkill(process.cwd(), "review-check", { scope: "project" }, { afterWrite: () => process.exit(75) })',
    )

    const added = successWithWarnings(
      cwd,
      'skill',
      'add',
      './b-src/ext',
      '--host',
      'codex',
    )

    expect(added.stderr).toContain(
      `Kept skill copy at ${shownPath(copy)} from an interrupted removal. Removed the .atlas-skill.json file that Atlas added to it. ${extNote}`,
    )

    expectNoDeleteAdvice(added)
    expect(existsSync(copy)).toBe(true)
    expect(run(cwd, 'sync').code).toBe(0)
  },
)

test.skipIf(process.platform === 'win32')(
  'doctor, sync and skill remove protect a copy that an unpinned catalog route climbs out of with ..',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    const catalog = join(cwd, 'real-catalog')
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
    const copy = join(cwd, '.agents/skills/review-check')
    const lock = join(cwd, 'atlas.skills.lock.json')
    const older = readFileSync(lock)

    symlinkSync(
      '.agents/skills/review-check/../../../real-catalog',
      join(cwd, 'cat-link'),
      'dir',
    )

    const manifest = JSON.parse(readFileSync(join(cwd, 'atlas.json'), 'utf8'))

    writeFileSync(
      join(cwd, 'atlas.json'),
      JSON.stringify({ ...manifest, sources: { team: './cat-link' } }),
    )

    success(cwd, 'skill', 'add', 'team/notes@1.0.0', '--host', 'codex')
    writeFileSync(lock, older)
    selectProjectHosts(cwd, ['claude'])

    const advice =
      'This folder may hold the source of the selected skill "notes-check". Leave it in place. Rerun atlas skill add with the same source and hosts to restore its pin, then run atlas sync.'

    const doctor = run(cwd, 'doctor')
    expect(doctor.code).toBe(1)
    expect(doctor.stdout).toContain(advice)
    expectNoDeleteAdvice(doctor)

    const synced = run(cwd, 'sync', '--dry-run')
    expect(synced.code).toBe(1)
    expect(synced.stderr).toContain(advice)
    expectNoDeleteAdvice(synced)

    const removed = successWithWarnings(cwd, 'skill', 'remove', 'review-check')
    expect(removed.stderr).toContain(advice)
    expectNoDeleteAdvice(removed)
    expect(existsSync(copy)).toBe(true)
  },
)

// Root reads every folder, and Windows tests use icacls via withoutAccess.
const skipAccess = process.getuid?.() === 0

test.skipIf(skipAccess)(
  'doctor and skill remove withhold delete commands when a selected skill source route passes through an inaccessible folder',
  () => {
    const cwd = fixture()
    localSkill(cwd)

    const locked = join(cwd, 'locked')
    const other = join(locked, 'other-source')
    mkdirSync(other, { recursive: true })

    writeFileSync(
      join(other, 'SKILL.md'),
      instructions.replace('name: review-check', 'name: other-check'),
    )

    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    success(cwd, 'skill', 'add', './locked/other-source', '--host', 'codex')

    const copy = join(cwd, '.agents/skills/review-check')
    writeFileSync(join(copy, 'extra.md'), 'Local note.\n')
    selectProjectHosts(cwd, ['claude'])

    const uncertainNote =
      'This folder may hold the source of the selected skill "other-check". Leave it in place.'

    withoutAccess(locked, () => {
      const doctor = run(cwd, 'doctor')
      expect(doctor.code).toBe(0)
      expect(doctor.stdout).toContain(uncertainNote)
      expectNoOutput(doctor, 'This folder holds the source')
      expectNoDeleteAdvice(doctor)

      const removed = successWithWarnings(
        cwd,
        'skill',
        'remove',
        'review-check',
      )

      expect(removed.stderr).toContain(uncertainNote)
      expectNoOutput(removed, 'This folder holds the source')
      expectNoDeleteAdvice(removed)
    })

    expect(existsSync(copy)).toBe(true)
  },
)

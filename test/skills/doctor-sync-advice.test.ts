import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  folderDeleteCommand,
  homesSupport,
  linkDeleteCommand,
  shownPath,
  shellArgument,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport

const {
  fixture,
  localSkill,
  run,
  interrupt,
  interruptRemoval,
  selectProjectHosts,
  success,
} = skillsSupport

const stopLabel =
  '.atlas/skill-transactions/00000000-0000-0000-0000-000000000001.json'

const stop = `atlas sync stops at ${stopLabel} first.`

// What sync does after the stop at earlier.
function after(earlier: string) {
  return `atlas sync stops at ${earlier} first. After you fix it, atlas sync`
}

const afterStop = after(stopLabel)

const loadNote =
  'atlas sync changes no skill while a selected skill fails to load or to plan its install.'

function installed() {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')

  return cwd
}

function stopRecord(cwd: string) {
  const folder = join(cwd, '.atlas/skill-transactions')
  mkdirSync(folder, { recursive: true })
  const record = join(folder, '00000000-0000-0000-0000-000000000001.json')
  writeFileSync(record, '{}')

  return record
}

test.each(['an empty folder', 'a folder with notes', 'a regular file'])(
  'doctor defers dropping a removal record when the staging path holds %s',
  (kind) => {
    const cwd = installed()
    interruptRemoval(cwd, 'afterStaging')
    const base = join(cwd, '.agents/skills')

    const staging = join(
      base,
      readdirSync(base).find((name) => name.startsWith('.atlas-staging-'))!,
    )

    if (kind === 'a folder with notes')
      writeFileSync(join(staging, 'notes.md'), 'Keep these notes.\n')

    if (kind === 'a regular file') {
      renameSync(staging, join(cwd, 'original-staging'))
      writeFileSync(staging, 'Keep this file.\n')
    }

    const record = stopRecord(cwd)
    expect(run(cwd, 'sync').code).toBe(1)
    expect(existsSync(staging)).toBe(true)
    const records = join(cwd, '.atlas/skill-removals')
    expect(readdirSync(records)).toHaveLength(1)

    const doctor = run(cwd, 'doctor')
    expect(doctor.code).toBe(1)
    expect(doctor.stdout).toContain('Recorded skill install stops atlas sync.')

    expect(doctor.stdout).toContain(
      `Recorded skill removal stopped before it recorded its staging folder's identity. ${afterStop} drops this record and leaves the skill copy as it is. ${loadNote}`,
    )

    if (kind === 'a regular file') {
      expect(doctor.stdout).toContain(
        `A file occupies the staging path of a recorded removal that stopped before it recorded its staging folder's identity. ${afterStop} drops this record and leaves this file. ${loadNote}`,
      )
    } else {
      const action =
        kind === 'an empty folder'
          ? 'removes this empty folder'
          : 'leaves this folder'

      expect(doctor.stdout).toContain(
        `Skill staging directory belongs to a recorded removal that stopped before it recorded this folder's identity. ${afterStop} drops this record and ${action}. ${loadNote}`,
      )
    }

    expect(doctor.stdout).not.toContain(folderDeleteCommand(staging))

    rmSync(record)
    expect(run(cwd, 'sync').code).toBe(0)
    expect(readdirSync(records)).toEqual([])
    expect(existsSync(staging)).toBe(kind !== 'an empty folder')
  },
)

test('doctor defers finishing a removal and reinstalling a missing copy while a record stops sync', () => {
  const cwd = installed()
  const source = join(cwd, 'missing-check')
  mkdirSync(source)

  writeFileSync(
    join(source, 'SKILL.md'),
    skillsSupport.instructions.replace(
      'name: review-check',
      'name: missing-check',
    ),
  )

  success(cwd, 'skill', 'add', './missing-check', '--host', 'codex')
  const missing = join(cwd, '.agents/skills/missing-check')
  renameSync(missing, join(cwd, 'missing-copy-aside'))
  interruptRemoval(cwd, 'afterWrite')
  const record = stopRecord(cwd)

  expect(run(cwd, 'sync').code).toBe(1)
  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    `Skill "missing-check" is missing from ${shownPath(missing)}. ${afterStop} reinstalls it there.`,
  )

  expect(doctor.stdout).toContain(
    `Skill copy "review-check" holds an Atlas ownership file, but the skill is not selected for this folder. ${afterStop} finishes this copy's recorded removal. ${loadNote}\n`,
  )

  expect(doctor.stdout).not.toContain(
    'Run atlas sync to finish its recorded removal.',
  )

  rmSync(record)
  const unblocked = run(cwd, 'doctor').stdout

  expect(unblocked).toContain(
    `is missing from ${shownPath(missing)}. atlas sync reinstalls it there.`,
  )

  expect(unblocked).toContain('Run atlas sync to finish its recorded removal.')
})

test.each(['an unchanged copy', 'a changed route'])(
  'doctor defers retirement for %s while a record stops sync',
  (kind) => {
    const cwd = installed()
    const copy = join(cwd, '.agents/skills/review-check')

    if (kind === 'a changed route') {
      const moved = join(cwd, 'copy-aside')
      renameSync(copy, moved)
      symlinkSync(moved, copy, 'dir')
    }

    selectProjectHosts(cwd, ['claude'])
    const record = stopRecord(cwd)
    expect(run(cwd, 'sync').code).toBe(1)
    expect(existsSync(copy)).toBe(true)

    const doctor = run(cwd, 'doctor')
    expect(doctor.code).toBe(1)

    if (kind === 'a changed route') {
      expect(doctor.stdout).toContain(
        `${afterStop} drops this record and leaves what is at that path because its recorded route changed. ${loadNote}\nTo delete the link, run:\n  ${linkDeleteCommand(copy)}`,
      )
    } else {
      expect(doctor.stdout).toContain(
        `${afterStop} moves or removes it. ${loadNote}`,
      )
    }

    rmSync(record)
    expect(run(cwd, 'sync').code).toBe(0)
    expect(existsSync(copy)).toBe(kind === 'a changed route')
  },
)

test.each(['a stopped journal', 'a blocked target'])(
  'doctor defers retirement of a file when sync hits %s',
  (blocker) => {
    const cwd = installed()
    const copy = join(cwd, '.agents/skills/review-check')
    renameSync(copy, join(cwd, 'copy-aside'))
    writeFileSync(copy, 'Mine.\n')
    selectProjectHosts(cwd, ['claude'])

    if (blocker === 'a stopped journal') {
      stopRecord(cwd)
    } else {
      const target = join(cwd, '.claude/skills/review-check')
      mkdirSync(join(target, '..'), { recursive: true })
      writeFileSync(target, 'Also mine.\n')
    }

    expect(run(cwd, 'sync').code).toBe(1)
    const doctor = run(cwd, 'doctor')
    expect(doctor.code).toBe(1)
    skillsSupport.expectNoOutput(doctor, 'To delete')

    const advice =
      blocker === 'a stopped journal'
        ? `${afterStop} drops the retired skill install record and leaves the file at ${shownPath(copy)} in place.`
        : `A file occupies the retired skill copy path ${shownPath(copy)}. ${after('.claude/skills/review-check')} drops the install record.`

    expect(doctor.stdout).toContain(advice)
    expect(doctor.stdout).toContain(loadNote)
    expect(readFileSync(copy, 'utf8')).toBe('Mine.\n')
  },
)

test('doctor keeps the scope and home when a journal defers retirement of a user file', () => {
  const { cwd, root, flags, copy, records } =
    skillsSupport.installedCopy('user')

  const profile = join(root, '.atlas/atlas.json')
  const config = JSON.parse(readFileSync(profile, 'utf8'))

  writeFileSync(
    profile,
    JSON.stringify({ ...config, hosts: ['claude', 'codex'] }),
  )

  success(cwd, 'sync', ...flags)

  const selection = records[0]!
  const manifest = JSON.parse(readFileSync(selection, 'utf8'))
  manifest.skills['review-check'].hosts = ['codex']
  writeFileSync(selection, JSON.stringify(manifest))
  renameSync(copy, join(root, 'copy-aside'))
  writeFileSync(copy, 'Mine.\n')
  stopRecord(root)

  const doctor = run(cwd, 'doctor', ...flags)
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    `${after(`~/${stopLabel}`)} --scope user --home ${shellArgument(root)} drops the retired skill install record and leaves the file at ${shownPath(copy)} in place. ${loadNote}`,
  )

  skillsSupport.expectNoOutput(doctor, 'To delete')
  expect(readFileSync(copy, 'utf8')).toBe('Mine.\n')
})

test('doctor qualifies the drop while a selected skill fails to load', () => {
  const cwd = installed()
  interruptRemoval(cwd, 'afterStaging')
  rmSync(join(cwd, 'review-check'), { recursive: true })
  rmSync(join(cwd, '.atlas/skill-cache'), { recursive: true })

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain('Skill "review-check" did not sync.')
  expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toHaveLength(1)

  const doctor = run(cwd, 'doctor').stdout
  expect(doctor).not.toContain(stop)

  expect(doctor).toContain(
    `atlas sync drops this record and leaves the skill copy as it is. ${loadNote}`,
  )

  expect(doctor).toContain(
    `atlas sync drops this record and removes this empty folder. ${loadNote}`,
  )
})

test('doctor defers dropping a record while a readable install record fails its route check', () => {
  const cwd = installed()
  const alpha = join(cwd, 'alpha')
  mkdirSync(alpha)

  writeFileSync(
    join(alpha, 'SKILL.md'),
    skillsSupport.instructions.replace('name: review-check', 'name: alpha'),
  )

  interrupt(
    cwd,
    'installSkillLines(process.cwd(), "./alpha", { scope: "project", hosts: ["codex"] }, undefined, { afterStagedFile: () => process.exit(75) })',
  )

  const records = join(cwd, '.atlas/skill-transactions')
  const [id] = readdirSync(records)
  expect(id).toBeDefined()
  const record = join(records, id!)
  const aside = join(cwd, 'alpha-journal.json')
  renameSync(record, aside)
  interruptRemoval(cwd, 'afterStaging')
  renameSync(aside, record)

  const route = join(cwd, '.agents/skills/alpha')
  symlinkSync(alpha, route, 'dir')
  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  const reason = `Skill destination "${shownPath(route)}" of an interrupted install is now a link.`
  expect(sync.stderr).toContain(reason)

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    `Recorded skill install stops atlas sync. ${reason}`,
  )

  expect(doctor.stdout).toContain(
    `${after(`.atlas/skill-transactions/${id}`)} drops this record and removes this empty folder. ${loadNote}\n`,
  )
})

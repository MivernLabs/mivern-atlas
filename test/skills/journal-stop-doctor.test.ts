import { join } from 'node:path'
import {
  mkdirSync,
  readFileSync,
  readdirSync,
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

const { fixture, localSkill, run, interrupt, interruptRemoval, instructions } =
  skillsSupport

function stagingIn(base: string) {
  const [stage] = readdirSync(base).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )

  expect(stage).toBeDefined()

  return join(base, stage!)
}

// A project update that stopped after it staged a file.
function projectUpdate(host: 'codex' | 'claude' = 'codex') {
  const cwd = fixture()
  const source = localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(run(cwd, 'skill', 'add', './review-check', '--host', host).code).toBe(
    0,
  )

  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: [${JSON.stringify(host)}] }, undefined, { afterStagedFile: () => process.exit(75) })`,
  )

  return cwd
}

function linkStaging(cwd: string) {
  const base = join(cwd, '.agents/skills')
  const staging = stagingIn(base)
  const moved = join(cwd, '.claude/skills', 'moved-staging')
  mkdirSync(join(cwd, '.claude/skills'), { recursive: true })
  renameSync(staging, moved)
  symlinkSync(moved, staging, 'dir')

  return { staging, moved }
}

test.each(['SKILL.md is missing', 'the copy folder is empty'])(
  'doctor reports the stopping record instead of a missing copy when %s',
  (layout) => {
    const cwd = projectUpdate()
    linkStaging(cwd)
    const copy = join(cwd, '.agents/skills/review-check')

    if (layout === 'the copy folder is empty') {
      renameSync(copy, join(cwd, 'copy-aside'))
      mkdirSync(copy)
    } else {
      rmSync(join(copy, 'SKILL.md'))
    }

    const sync = run(cwd, 'sync')
    const doctor = run(cwd, 'doctor')
    expect(sync.code).toBe(1)
    expect(doctor.code).toBe(sync.code)
    expect(doctor.stdout).toContain('Recorded skill install stops atlas sync.')

    expect(doctor.stdout).not.toContain(
      'is missing from its recorded install path',
    )
  },
)

// The user moved the staging folder and linked its old path to it, then
// moved the installed copy aside and put a regular file at its path. The
// journal stops sync for its staging link. The file at the copy path is a
// separate failure, which sync still reports once the staging folder is
// back, so doctor keeps the copy's line.
test('doctor reports a copy path failure that the journal stop does not cover', () => {
  const cwd = projectUpdate()
  const { staging, moved } = linkStaging(cwd)
  const copy = join(cwd, '.agents/skills/review-check')
  renameSync(copy, join(cwd, 'copy-aside'))
  writeFileSync(copy, 'Not a folder.\n')

  const doctor = run(cwd, 'doctor')
  expect(doctor.stdout).toContain('Recorded skill install stops atlas sync.')

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'fail',
      '.agents/skills/review-check/SKILL.md',
      `Expected a folder at the recorded skill copy path ${shownPath(copy)}.\n`,
    ),
  )

  expect(doctor.stdout).not.toContain(
    'is missing from its recorded install path',
  )

  expect(doctor.code).toBe(1)

  rmSync(staging)
  renameSync(moved, staging)
  expect(run(cwd, 'sync').code).toBe(1)
})

test('sync asks to restore a project host folder replaced by a file', () => {
  const cwd = projectUpdate('claude')
  const base = join(cwd, '.claude/skills')
  const moved = join(cwd, 'moved-skills')
  renameSync(base, moved)
  writeFileSync(base, 'Not a folder.\n')

  const message = `Skill destination "${shownPath(join(base, 'review-check'))}" of an interrupted install is blocked. A file replaced the recorded target folder ${shownPath(base)}. Put that folder back. Then run atlas sync.`
  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain(message)
  expect(sync.stderr).not.toContain('Give Atlas access')
  expect(sync.stderr).not.toContain('Report this error')
  expect(sync.stderr).not.toContain('Atlas wrote the guidance')

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    `Recorded skill install stops atlas sync. ${message}`,
  )

  expect(doctor.stdout).not.toContain('changed during reconciliation')
  expect(doctor.stdout).not.toContain('Give Atlas access')

  rmSync(base)
  renameSync(moved, base)
  const recovered = run(cwd, 'sync')
  expect(recovered.stderr).toBe('')
  expect(recovered.code).toBe(0)
})

// A removal stopped at hook, and the user then edited the journal's
// requested path to one outside every host folder. Sync decodes the route
// before it drops or recovers any journal, so it stops.
function editedRemoval(hook: string) {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  interruptRemoval(cwd, hook)
  const journals = join(cwd, '.atlas/skill-removals')
  const [record] = readdirSync(journals)
  expect(record).toBeDefined()
  const path = join(journals, record!)
  const journal = JSON.parse(readFileSync(path, 'utf8'))
  journal.route.requested = 'elsewhere/review-check'
  writeFileSync(path, JSON.stringify(journal))

  return cwd
}

test.each(['afterStaging', 'afterJournal'])(
  'doctor reports the stop of a removal journal with an invalid route at %s',
  (hook) => {
    const cwd = editedRemoval(hook)

    const sync = run(cwd, 'sync')
    expect(sync.code).toBe(1)
    expect(sync.stderr).toContain('Invalid recorded path')

    const doctor = run(cwd, 'doctor').stdout
    expect(doctor).toContain('Recorded skill removal stops atlas sync.')

    expect(doctor).toContain(
      'Skill staging directory belongs to a recorded removal that atlas sync cannot recover yet.',
    )

    expect(doctor).not.toContain('drops this record')
    expect(doctor).not.toContain('recorded install')
  },
)

// Installs of alpha and beta both stopped after they staged a file. The
// user then moved alpha's staging folder and linked its old path to it.
// Sync plans every record before it recovers any, so alpha's record stops
// it before it recovers beta's.
test("doctor tells no one to run sync for a record that another skill's record stops", () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  const journals = join(cwd, '.atlas/skill-transactions')

  const install = (name: string) => {
    mkdirSync(join(cwd, name))

    writeFileSync(
      join(cwd, name, 'SKILL.md'),
      instructions.replace('name: review-check', `name: ${name}`),
    )

    interrupt(
      cwd,
      `installSkillLines(process.cwd(), "./${name}", { scope: "project", hosts: ["codex"] }, undefined, { afterStagedFile: () => process.exit(75) })`,
    )

    const [record] = readdirSync(journals)
    expect(record).toBeDefined()
    const path = join(journals, record!)
    const { staging } = JSON.parse(readFileSync(path, 'utf8'))

    return { path, staging: join(cwd, staging) }
  }

  const alpha = install('alpha')
  const aside = join(cwd, 'alpha-journal.json')
  renameSync(alpha.path, aside)
  const beta = install('beta')
  renameSync(aside, alpha.path)
  const moved = join(cwd, 'moved-staging')
  renameSync(alpha.staging, moved)
  symlinkSync(moved, alpha.staging, 'dir')

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  expect(readdirSync(beta.staging).length).toBeGreaterThan(0)

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)
  expect(doctor.stdout).toContain('Recorded skill install stops atlas sync.')

  expect(doctor.stdout).toContain(
    'Skill staging directory belongs to a recorded install. atlas sync stops on another record before it recovers this one.',
  )

  expect(doctor.stdout).not.toContain('to recover it.')
})

import { join } from 'node:path'
import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport

const { fixture, homeFixture, localSkill, run, interrupt, instructions } =
  skillsSupport

const prefix = '.atlas-staging-'

// Whether this disk finds a file under a name in another case.
function caseInsensitiveDisk() {
  const folder = fixture()
  writeFileSync(join(folder, 'probe'), '')

  return existsSync(join(folder, 'PROBE'))
}

const ignoresCase = caseInsensitiveDisk()

// A project Codex update that stopped at hook, with the name of its
// staging folder in .agents/skills.
function interruptedUpdate(hook: string) {
  const cwd = fixture()
  const source = localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { ${hook}: () => process.exit(75) })`,
  )

  const base = join(cwd, '.agents/skills')
  const [stage] = readdirSync(base).filter((name) => name.startsWith(prefix))
  expect(stage).toBeDefined()

  return { cwd, base, stage: stage! }
}

// The staging folder's name with its skill name in upper case.
function upperCased(stage: string) {
  return prefix + stage.slice(prefix.length).toUpperCase()
}

// The doctor lines that name a staging folder.
function stagingLines(doctor: string) {
  return doctor.split('\n').filter((line) => line.includes(prefix))
}

// Windows NTFS keeps the letter case a path is given, so doctor's scan and
// the journal can spell the same staging folder in two cases there.
test.skipIf(!ignoresCase)(
  'doctor matches a recovering journal to its staging folder renamed only in case',
  () => {
    const { cwd, base, stage } = interruptedUpdate('afterStagedFile')
    renameSync(join(base, stage), join(base, upperCased(stage)))

    const doctor = run(cwd, 'doctor').stdout
    const lines = stagingLines(doctor)

    expect(
      lines.filter((line) => line.includes('.agents/skills/')),
    ).toHaveLength(1)

    expect(doctor).toContain(
      'Skill staging directory belongs to a recorded transaction.',
    )

    expect(doctor).not.toContain('left from an interrupted run')
    expect(doctor).not.toContain('rm -r')
    expect(doctor).not.toContain('Remove-Item')
  },
)

test.skipIf(!ignoresCase)(
  'doctor names a dropped staging folder renamed only in case once',
  () => {
    const { cwd, base, stage } = interruptedUpdate('afterStaging')
    writeFileSync(join(base, stage, 'notes.md'), 'Notes.\n')
    renameSync(join(base, stage), join(base, upperCased(stage)))

    const doctor = run(cwd, 'doctor').stdout

    expect(
      stagingLines(doctor).filter((line) => line.includes('! ')),
    ).toHaveLength(1)

    expect(doctor).toContain(
      "belongs to a recorded install that stopped before it recorded this folder's identity",
    )
  },
)

// The user moved the staging folder into .claude/skills and linked its old
// path to it, spelling the link's target in another case than the disk. The
// journal stops sync on the link, and the folder the link leads to may be
// the staging folder the journal needs, so doctor prints no delete command
// for it.
test.skipIf(!ignoresCase)(
  'doctor prints no delete command for a staging folder that a link spells in another case',
  () => {
    const { cwd, base, stage } = interruptedUpdate('afterStagedFile')
    const claude = join(cwd, '.claude/skills')
    mkdirSync(claude, { recursive: true })
    renameSync(join(base, stage), join(claude, stage))

    symlinkSync(
      join(cwd, '.CLAUDE/SKILLS', upperCased(stage)),
      join(base, stage),
      'dir',
    )

    const doctor = run(cwd, 'doctor')
    expect(doctor.stdout).toContain('Recorded skill install stops atlas sync.')

    expect(doctor.stdout).toContain(
      "A record's staging path links to this folder.",
    )

    expect(doctor.stdout).not.toContain('rm -r')
    expect(doctor.stdout).not.toContain('Remove-Item')
    expect(doctor.code).toBe(1)
  },
)

// The disk spells the Claude folder .claude/Skills, which Atlas scans as
// .claude/skills, and the journal's staging path links to a folder there.
test.skipIf(!ignoresCase)(
  'doctor prints no delete command for a linked staging folder in a host folder spelled in another case',
  () => {
    const cwd = fixture()
    mkdirSync(join(cwd, '.claude/Skills'), { recursive: true })
    const source = localSkill(cwd)
    expect(run(cwd, 'init').code).toBe(0)

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
    ).toBe(0)

    writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

    interrupt(
      cwd,
      'installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { afterStagedFile: () => process.exit(75) })',
    )

    const base = join(cwd, '.agents/skills')
    const [stage] = readdirSync(base).filter((name) => name.startsWith(prefix))
    expect(stage).toBeDefined()
    const moved = join(cwd, '.claude/Skills', stage!)
    renameSync(join(base, stage!), moved)
    symlinkSync(moved, join(base, stage!), 'dir')

    // .claude/Skills is no link, so doctor names the record's link to the
    // folder.
    const doctor = run(cwd, 'doctor')
    expect(doctor.stdout).toContain('Recorded skill install stops atlas sync.')

    expect(doctor.stdout).toContain(
      "A record's staging path links to this folder.",
    )

    expect(doctor.stdout).not.toContain('Its path leads through a link')
    expect(doctor.stdout).not.toContain('rm -r')
    expect(doctor.stdout).not.toContain('Remove-Item')
    expect(doctor.code).toBe(1)
  },
)

// The disk spells the personal Claude folder ~/.Claude/Skills, and a first
// install stopped before it recorded its staging folder's identity. The
// journal records the disk's spelling, and doctor scans ~/.claude/skills.
// Neither path leads through a link, so sync removes the empty folder, and
// doctor says so.
test.skipIf(!ignoresCase)(
  'doctor says sync removes an empty staging folder in a personal host folder spelled in another case',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const scope = ['--scope', 'user', '--home', home]
    localSkill(cwd)
    expect(run(cwd, 'init', ...scope).code).toBe(0)
    mkdirSync(join(home, '.Claude/Skills'), { recursive: true })

    interrupt(
      cwd,
      `installSkillLines(process.cwd(), "./review-check", { scope: "user", home: ${JSON.stringify(home)}, hosts: ["claude"] }, undefined, { afterStaging: () => process.exit(75) })`,
      home,
    )

    const base = join(home, '.Claude/Skills')
    const [stage] = readdirSync(base).filter((name) => name.startsWith(prefix))
    expect(stage).toBeDefined()

    const doctor = run(cwd, 'doctor', ...scope).stdout

    expect(doctor).toContain(
      "belongs to a recorded install that stopped before it recorded this folder's identity. atlas sync drops this record and removes this empty folder.",
    )

    expect(doctor).not.toContain('Its path leads through a link')

    const sync = run(cwd, 'sync', ...scope)
    expect(sync.code).toBe(0)
    expect(existsSync(join(base, stage!))).toBe(false)
  },
)

// On a disk that reads case, the user renamed the staging folder in case,
// and two hard links to one file, named in both cases, sit beside it. They
// share one identity, but the listing holds both names, so doctor knows the
// folder reads case. Sync finds no folder at the recorded path, so doctor
// does not say sync recovers it, and withholds the delete command by id.
test.skipIf(ignoresCase)(
  'doctor calls a staging folder renamed in case unrecorded beside hard links named in both cases',
  () => {
    const { cwd, base, stage } = interruptedUpdate('afterStagedFile')
    renameSync(join(base, stage), join(base, upperCased(stage)))
    writeFileSync(join(base, '.atlas-staging-a0'), '')
    linkSync(join(base, '.atlas-staging-a0'), join(base, '.ATLAS-STAGING-A0'))

    const doctor = run(cwd, 'doctor').stdout

    const lines = stagingLines(doctor).filter(
      (line) => line.includes('! ') && line.includes(upperCased(stage)),
    )

    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('left from an interrupted run')

    expect(doctor).toContain(
      "This folder's name ends in the id of skill install record",
    )

    expect(doctor).not.toContain('rm -r')
    expect(doctor).not.toContain('Remove-Item')
  },
)

// On a disk that reads case, an update stopped after moving the old copy
// into previous, and the staging folder was renamed only in letter case.
// Sync stops on the record, and doctor prints no delete command for the
// renamed folder because its name ends in that record's id.
test.skipIf(ignoresCase)(
  'doctor prints no delete command for a case-renamed staging folder holding previous on a case-sensitive disk',
  () => {
    const cwd = fixture()
    const source = localSkill(cwd)
    expect(run(cwd, 'init').code).toBe(0)

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
    ).toBe(0)

    writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

    interrupt(
      cwd,
      `installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, {
        exchange: () => false,
        rename(from, to) {
          require("node:fs").renameSync(from, to);
          if (require("node:path").basename(to) === "previous") process.exit(75);
        },
      })`,
    )

    const base = join(cwd, '.agents/skills')
    const [stage] = readdirSync(base).filter((name) => name.startsWith(prefix))
    expect(stage).toBeDefined()
    const renamed = stage!.replace('review-check', 'Review-Check')
    renameSync(join(base, stage!), join(base, renamed))
    expect(existsSync(join(base, renamed, 'previous/SKILL.md'))).toBe(true)

    const [record] = readdirSync(join(cwd, '.atlas/skill-transactions'))
    expect(record).toBeDefined()

    const sync = run(cwd, 'sync')
    expect(sync.code).toBe(1)
    expect(sync.stderr).toContain('Unexpected or modified content')

    const doctor = run(cwd, 'doctor')
    expect(doctor.code).toBe(1)
    expect(doctor.stdout).toContain('Recorded skill install stops atlas sync.')

    expect(doctor.stdout).toContain(
      `This folder's name ends in the id of skill install record .atlas/skill-transactions/${record!}. The folder may hold the skill copy. Atlas prints no command to delete this folder.`,
    )

    expect(doctor.stdout).not.toContain('rm -r')
    expect(doctor.stdout).not.toContain('Remove-Item')
  },
)

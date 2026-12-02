import { basename, dirname, join } from 'node:path'
import {
  existsSync,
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
  folderDeleteCommand,
  folderMoveCommand,
  homesSupport,
  skillsSupport,
  withoutAccess,
} from '../support/index.ts'

const { test, directory } = homesSupport

const {
  fixture,
  homeFixture,
  localSkill,
  run,
  interrupt,
  interruptRemoval,
  instructions,
} = skillsSupport

const prefix = '.atlas-staging-'
const otherId = '11111111-1111-4111-8111-111111111111'
const skipAccess = process.getuid?.() === 0

const unstartedStopped =
  "Skill staging directory belongs to a recorded install that stopped before it recorded this folder's identity. atlas sync stops on another record. After you fix that record, atlas sync drops this record and leaves this folder."

const previousStopHook = `{
  exchange: () => false,
  rename(from, to) {
    require("node:fs").renameSync(from, to);
    if (require("node:path").basename(to) === "previous") process.exit(75);
  },
}`

function installed(scope: string[] = []) {
  const cwd = fixture()
  const source = localSkill(cwd)
  expect(run(cwd, 'init', ...scope).code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex', ...scope)
      .code,
  ).toBe(0)

  return { cwd, source }
}

function interruptedUpdate(home?: string) {
  const scope = home ? ['--scope', 'user', '--home', home] : []
  const { cwd, source } = installed(scope)
  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

  const options = home
    ? `{ scope: "user", home: ${JSON.stringify(home)}, hosts: ["codex"] }`
    : '{ scope: "project", hosts: ["codex"] }'

  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./review-check", ${options}, undefined, ${previousStopHook})`,
    home,
  )

  return { cwd, staging: onlyStaging(join(home ?? cwd, '.agents/skills')) }
}

function onlyStaging(base: string) {
  const [stage] = readdirSync(base).filter((name) => name.startsWith(prefix))
  expect(stage).toBeDefined()

  return join(base, stage!)
}

function onlyJournal(folder: string) {
  const [name] = readdirSync(folder)
  expect(name).toBeDefined()

  return { name: name!, path: join(folder, name!) }
}

function expectNoDelete(doctor: string, folder: string) {
  expect(doctor).not.toContain('rm -r')
  expect(doctor).not.toContain('Remove-Item')
  expect(doctor).not.toContain(folderDeleteCommand(folder))
}

function writeRecord(
  root: string,
  folder: string,
  id: string,
  staging: string,
  extra: Record<string, unknown> = {},
) {
  const records = join(root, '.atlas', folder)
  mkdirSync(records, { recursive: true })
  const record = join(records, `${id}.json`)

  const payload = {
    name: 'other-skill',
    route: {
      requested: '.agents/skills/other-skill',
      destination: '.agents/skills/other-skill',
    },
    staging,
    backup: `${staging}/previous`,
    ...extra,
  }

  writeFileSync(record, JSON.stringify(payload))

  return { record, staging: join(root, staging) }
}

// Reproduces #144. An install stops after moving the old copy into previous.
// A second unstarted install record uses the same staging id with another
// staging path, and the first staging folder moves to that path.
test('doctor prints no delete command when a stopping record shares its id with a path-matched unstarted record', () => {
  const { cwd, staging } = interruptedUpdate()
  expect(existsSync(join(staging, 'previous/SKILL.md'))).toBe(true)
  const records = join(cwd, '.atlas/skill-transactions')
  const journal = onlyJournal(records)
  const id = basename(journal.name, '.json')
  const renamedRecord = join(records, `${otherId}.json`)
  renameSync(journal.path, renamedRecord)

  const second = writeRecord(
    cwd,
    'skill-transactions',
    id,
    `.agents/skills/${prefix}other-skill.${id}`,
  )

  renameSync(staging, second.staging)
  expect(run(cwd, 'sync').code).toBe(1)

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)
  expect(doctor.stdout).toContain(unstartedStopped)

  expect(doctor.stdout).toContain(
    `This folder's name ends in the id of skill install record .atlas/skill-transactions/${otherId}.json. The folder may hold the skill copy. Atlas prints no command to delete this folder.`,
  )

  expectNoDelete(doctor.stdout, second.staging)

  // Moving the second record aside and restoring the first record and staging
  // folder names lets sync recover the backup from that folder.
  const aside = directory('atlas-aside-')
  renameSync(second.record, join(aside, `${id}.json`))
  renameSync(renamedRecord, journal.path)
  renameSync(second.staging, staging)

  expect(run(cwd, 'sync').code).toBe(0)

  expect(existsSync(join(cwd, '.agents/skills/review-check/SKILL.md'))).toBe(
    true,
  )
})

// A removal record that needs recovery does not stop sync, while an unstarted
// install record with the same id matches the moved staging folder by path.
test('doctor prints no delete command when a recovering record shares its id with a path-matched unstarted record', () => {
  const { cwd } = installed()
  interruptRemoval(cwd, 'afterRemove')
  const staging = onlyStaging(join(cwd, '.agents/skills'))
  const removal = onlyJournal(join(cwd, '.atlas/skill-removals'))
  const id = basename(removal.name, '.json')

  const second = writeRecord(
    cwd,
    'skill-transactions',
    id,
    `.agents/skills/${prefix}other-skill.${id}`,
  )

  renameSync(staging, second.staging)

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(0)

  expect(doctor.stdout).toContain(
    "Skill staging directory belongs to a recorded install that stopped before it recorded this folder's identity. atlas sync drops this record and leaves this folder.",
  )

  expect(doctor.stdout).toContain(
    `This folder's name ends in the id of skill removal record .atlas/skill-removals/${removal.name}. The folder may hold the skill copy. Atlas prints no command to delete this folder.`,
  )

  expectNoDelete(doctor.stdout, second.staging)
})

// An unreadable record stops sync, while an unstarted removal record with the
// same id matches the moved staging folder by path.
test.skipIf(skipAccess)(
  'doctor prints no delete command when an unreadable record shares its id with a path-matched unstarted record',
  () => {
    const { cwd, staging } = interruptedUpdate()
    const journal = onlyJournal(join(cwd, '.atlas/skill-transactions'))
    const id = basename(journal.name, '.json')
    const data = JSON.parse(readFileSync(journal.path, 'utf8'))

    const second = writeRecord(
      cwd,
      'skill-removals',
      id,
      `.agents/skills/${prefix}other-skill.${id}`,
      {
        removal: true,
        previous: data.previous,
        ownership: { source: 'local:review-check', sha256: '0'.repeat(64) },
      },
    )

    renameSync(staging, second.staging)

    withoutAccess(journal.path, () => {
      const doctor = run(cwd, 'doctor')
      expect(doctor.code).toBe(1)

      expect(doctor.stdout).toContain(
        "Skill staging directory belongs to a recorded removal that stopped before it recorded this folder's identity. atlas sync stops on another record. After you fix that record, atlas sync drops this record and leaves this folder.",
      )

      expect(doctor.stdout).toContain(
        `This folder's name ends in the id of skill install record .atlas/skill-transactions/${journal.name}. Atlas cannot read that record. The folder may hold the skill copy. Atlas prints no command to delete this folder.`,
      )

      expectNoDelete(doctor.stdout, second.staging)
    })
  },
)

// A copied record matching the moved staging folder by path also matches its
// previous tree, while a stopping record shares the same id. Doctor withholds
// both the move command and the delete command.
test('doctor prints no move or delete command when a stopping record shares its id with a path-matched copied record', () => {
  const { cwd, staging } = interruptedUpdate()
  const records = join(cwd, '.atlas/skill-transactions')
  const journal = onlyJournal(records)
  const id = basename(journal.name, '.json')
  const data = JSON.parse(readFileSync(journal.path, 'utf8'))
  renameSync(journal.path, join(records, `${otherId}.json`))

  const second = writeRecord(
    cwd,
    'skill-transactions',
    id,
    `.agents/skills/${prefix}other-skill.${id}`,
    { identity: 'foreign-identity', previous: data.previous },
  )

  renameSync(staging, second.staging)

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    'Skill staging directory belongs to a recorded install that this machine did not start, as in a copied project or profile. atlas sync stops on another record. After you fix that record, atlas sync drops this record and leaves this folder.',
  )

  expect(doctor.stdout).toContain(
    `This folder's name ends in the id of skill install record .atlas/skill-transactions/${otherId}.json. The folder may hold the skill copy. Atlas prints no command to delete this folder.`,
  )

  expect(doctor.stdout).not.toContain(
    folderMoveCommand(
      join(second.staging, 'previous'),
      join(cwd, '.agents/skills/other-skill'),
    ),
  )

  expectNoDelete(doctor.stdout, second.staging)
})

// The path-matched unstarted record names a staging folder outside the host
// skill folders doctor scans. Doctor still checks the folder's id and prints
// no delete command.
test('doctor prints no delete command for an unscanned staging folder whose id matches a stopping record', () => {
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  const { cwd, staging } = interruptedUpdate(home)
  const records = join(home, '.atlas/skill-transactions')
  const journal = onlyJournal(records)
  const id = basename(journal.name, '.json')
  renameSync(journal.path, join(records, `${otherId}.json`))

  const shared = join(home, 'shared-skills')
  const claude = join(home, '.claude/skills')
  mkdirSync(shared)
  mkdirSync(dirname(claude), { recursive: true })
  symlinkSync(shared, claude, 'dir')

  const second = writeRecord(
    home,
    'skill-transactions',
    id,
    `shared-skills/${prefix}review-check.${id}`,
    {
      name: 'review-check',
      route: {
        requested: '.claude/skills/review-check',
        destination: 'shared-skills/review-check',
      },
    },
  )

  renameSync(staging, second.staging)
  rmSync(claude)
  mkdirSync(claude)

  const doctor = run(cwd, 'doctor', ...scope)
  expect(doctor.code).toBe(1)
  expect(doctor.stdout).toContain(unstartedStopped)

  expect(doctor.stdout).toContain(
    `This folder's name ends in the id of skill install record ~/.atlas/skill-transactions/${otherId}.json. The folder may hold the skill copy. Atlas prints no command to delete this folder.`,
  )

  expectNoDelete(doctor.stdout, second.staging)
})

// A dropped record without any stopping or recovering record sharing its id
// still keeps its delete command, and an empty folder keeps empty-folder advice.
test('doctor keeps delete advice for a standalone unstarted record and empty-folder advice beside a stopping record', () => {
  const { cwd, source } = installed()
  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

  interrupt(
    cwd,
    'installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { afterStaging: () => process.exit(75) })',
  )

  const staging = onlyStaging(join(cwd, '.agents/skills'))
  writeFileSync(join(staging, 'notes.md'), 'Notes.\n')

  const standalone = run(cwd, 'doctor')
  expect(standalone.code).toBe(0)
  expect(standalone.stdout).toContain(folderDeleteCommand(staging))
  expect(standalone.stdout).not.toContain('The folder may hold the skill copy.')

  const emptyCase = interruptedUpdate()
  const records = join(emptyCase.cwd, '.atlas/skill-transactions')
  const journal = onlyJournal(records)
  const id = basename(journal.name, '.json')
  renameSync(journal.path, join(records, `${otherId}.json`))

  const second = writeRecord(
    emptyCase.cwd,
    'skill-transactions',
    id,
    `.agents/skills/${prefix}other-skill.${id}`,
  )

  mkdirSync(second.staging)

  const doctor = run(emptyCase.cwd, 'doctor')
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    unstartedStopped.replace(
      'leaves this folder.',
      'removes this empty folder.',
    ),
  )

  expectNoDelete(doctor.stdout, second.staging)
})

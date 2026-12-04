import { basename, dirname, join } from 'node:path'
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
  folderDeleteCommand,
  folderMoveCommand,
  homesSupport,
  shellArgument,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, homeFixture, localSkill, run, interrupt, instructions } =
  skillsSupport

const prefix = '.atlas-staging-'
const otherId = '11111111-1111-4111-8111-111111111111'

const syncCommand = (home?: string) =>
  home ? `atlas sync --scope user --home ${shellArgument(home)}` : 'atlas sync'

// The record with otherId stops sync first.
const afterStop = (home?: string) =>
  `atlas sync stops at ${home ? '~/' : ''}.atlas/skill-transactions/${otherId}.json first. After you fix it, ${syncCommand(home)}`

const unstartedStopped = (home?: string) =>
  `Skill staging directory belongs to a recorded install that stopped before it recorded this folder's identity. ${afterStop(home)} drops this record and leaves this folder.`

const copiedStopped = (home?: string) =>
  `Skill staging directory belongs to a recorded install that this machine did not start, as in a copied project or profile. ${afterStop(home)} drops this record and leaves this folder.`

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
  id: string,
  staging: string,
  extra: Record<string, unknown> = {},
) {
  const records = join(root, '.atlas/skill-transactions')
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

function unscannedMatch(extra: Record<string, unknown> = {}) {
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  const { cwd, staging } = interruptedUpdate(home)
  const records = join(home, '.atlas/skill-transactions')
  const journal = onlyJournal(records)
  const id = basename(journal.name, '.json')
  const data = JSON.parse(readFileSync(journal.path, 'utf8'))
  renameSync(journal.path, join(records, `${otherId}.json`))

  const shared = join(home, 'shared-skills')
  const claude = join(home, '.claude/skills')
  mkdirSync(shared)
  mkdirSync(dirname(claude), { recursive: true })
  symlinkSync(shared, claude, 'dir')

  const second = writeRecord(
    home,
    id,
    `shared-skills/${prefix}review-check.${id}`,
    {
      name: 'review-check',
      route: {
        requested: '.claude/skills/review-check',
        destination: 'shared-skills/review-check',
      },
      ...extra,
      ...(extra.identity ? { previous: data.previous } : {}),
    },
  )

  renameSync(staging, second.staging)
  rmSync(claude)
  mkdirSync(claude)

  return { cwd, home, scope, second }
}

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
    id,
    `.agents/skills/${prefix}other-skill.${id}`,
    { identity: 'foreign-identity', previous: data.previous },
  )

  renameSync(staging, second.staging)

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)
  expect(doctor.stdout).toContain(copiedStopped())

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
  const { cwd, home, scope, second } = unscannedMatch()
  const doctor = run(cwd, 'doctor', ...scope)
  expect(doctor.code).toBe(1)
  expect(doctor.stdout).toContain(unstartedStopped(home))

  expect(doctor.stdout).toContain(
    `This folder's name ends in the id of skill install record ~/.atlas/skill-transactions/${otherId}.json. The folder may hold the skill copy. Atlas prints no command to delete this folder.`,
  )

  expectNoDelete(doctor.stdout, second.staging)
})

// The path-matched copied record names an unscanned staging folder whose
// previous tree matches, while a stopping record shares the same id. Doctor
// withholds both the move command and the delete command.
test('doctor prints no move or delete command for an unscanned copied staging folder whose id matches a stopping record', () => {
  const { cwd, home, scope, second } = unscannedMatch({
    identity: 'foreign-identity',
  })

  const doctor = run(cwd, 'doctor', ...scope)
  expect(doctor.code).toBe(1)
  expect(doctor.stdout).toContain(copiedStopped(home))

  expect(doctor.stdout).toContain(
    `This folder's name ends in the id of skill install record ~/.atlas/skill-transactions/${otherId}.json. The folder may hold the skill copy. Atlas prints no command to delete this folder.`,
  )

  expect(doctor.stdout).not.toContain('To restore the copy')

  expect(doctor.stdout).not.toContain(
    folderMoveCommand(
      join(second.staging, 'previous'),
      join(home, 'shared-skills/review-check'),
    ),
  )

  expectNoDelete(doctor.stdout, second.staging)
})

// A dropped record alone gives no ownership proof for a non-empty folder.
test('doctor gives no delete command for a standalone unstarted record', () => {
  const { cwd, source } = installed()
  writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

  interrupt(
    cwd,
    'installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { afterStaging: () => process.exit(75) })',
  )

  const staging = onlyStaging(join(cwd, '.agents/skills'))
  writeFileSync(join(staging, 'notes.md'), 'Notes.\n')

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(0)
  expectNoDelete(doctor.stdout, staging)
  expect(doctor.stdout).not.toContain('The folder may hold the skill copy.')
})

// An empty folder at an unstarted record's path stays safe to remove even when
// a stopping record shares its id.
test('doctor keeps empty-folder advice for an unstarted record beside a stopping record', () => {
  const { cwd } = interruptedUpdate()
  const records = join(cwd, '.atlas/skill-transactions')
  const journal = onlyJournal(records)
  const id = basename(journal.name, '.json')
  renameSync(journal.path, join(records, `${otherId}.json`))

  const second = writeRecord(
    cwd,
    id,
    `.agents/skills/${prefix}other-skill.${id}`,
  )

  mkdirSync(second.staging)

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    unstartedStopped().replace(
      'leaves this folder.',
      'removes this empty folder.',
    ),
  )

  expectNoDelete(doctor.stdout, second.staging)
})

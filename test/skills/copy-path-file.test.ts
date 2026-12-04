import { join } from 'node:path'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  readdirSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  homesSupport,
  shellArgument,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport

const {
  fixture,
  homeFixture,
  installedCopy,
  instructions,
  localSkill,
  personalUpdate,
  run,
  success,
  successWithWarnings,
} = skillsSupport

const content = 'Keep this file.\n'

function expectBlocked(
  cwd: string,
  flags: string[],
  obstruction: string,
  sync: string,
  removal = true,
): void {
  for (const args of [
    ['sync'],
    ['sync', '--dry-run'],
    ['skill', 'add', './review-check', '--host', 'claude'],
    ['doctor'],
    ...(removal
      ? [
          ['skill', 'remove', 'review-check'],
          ['skill', 'remove', 'review-check', '--dry-run'],
        ]
      : []),
  ]) {
    const result = run(cwd, ...args, ...flags)
    const output = result.stdout + result.stderr

    let retry = sync

    if (args[1] === 'add') retry = 'the command again'

    if (args[1] === 'remove')
      retry = sync.replace('atlas sync', 'atlas skill remove review-check')

    const message = `${obstruction} Then run ${retry}.`

    expect(result.code).toBe(1)
    expect(output).not.toContain('ENOTDIR')
    expect(output).not.toContain('Fix the skill')
    expect(output.split(message)).toHaveLength(2)
  }
}

test.each(['project', 'user'] as const)(
  'a file replacing an installed copy stops install and removal commands and doctor in %s scope',
  (scope) => {
    const { cwd, root, flags, copy, records, transactions } =
      installedCopy(scope)

    const before = records.map((file) => readFileSync(file))
    const savedCopy = join(root, 'copy-aside')
    renameSync(copy, savedCopy)
    writeFileSync(copy, content)

    const sync =
      scope === 'user'
        ? `atlas sync --scope user --home ${shellArgument(root)}`
        : 'atlas sync'

    expectBlocked(
      cwd,
      flags,
      `A file occupies the recorded skill copy path ${shownPath(copy)}. Move the file aside.`,
      sync,
    )

    expect(records.map((file) => readFileSync(file))).toEqual(before)
    expect(readdirSync(transactions)).toEqual([])
    expect(readFileSync(copy, 'utf8')).toBe(content)

    const aside = join(root, 'file-aside')
    renameSync(copy, aside)

    if (scope === 'project') renameSync(savedCopy, copy)

    success(cwd, 'sync', ...flags)

    expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(instructions)
    expect(readFileSync(aside, 'utf8')).toBe(content)
  },
)

test('a file blocks install planning when the journal has no matching local install record', () => {
  const home = join(homeFixture(), 'atlas home')
  const base = join(home, '.claude/skills')
  mkdirSync(home)

  const { cwd, scope } = personalUpdate(home, () => {
    mkdirSync(base, { recursive: true })
  })

  const copy = join(base, 'review-check')
  const records = join(home, '.atlas/skill-transactions')
  const [record] = readdirSync(records)
  const journal = join(records, record!)
  const legacy = JSON.parse(readFileSync(journal, 'utf8'))
  delete legacy.updating
  writeFileSync(journal, JSON.stringify(legacy) + '\n')

  const before = readFileSync(journal)
  const savedCopy = join(home, 'copy-aside')
  const installs = join(home, '.atlas/skill-installs.json')
  renameSync(installs, join(home, 'installs-aside'))
  renameSync(copy, savedCopy)
  writeFileSync(copy, content)

  expectBlocked(
    cwd,
    scope,
    `A file occupies the skill copy path ${shownPath(copy)}. Move the file aside.`,
    `atlas sync --scope user --home ${shellArgument(home)}`,
    false,
  )

  expect(readFileSync(journal)).toEqual(before)
  expect(readFileSync(copy, 'utf8')).toBe(content)
  expect(existsSync(installs)).toBe(false)

  renameSync(copy, join(home, 'file-aside'))
  renameSync(savedCopy, copy)
  success(cwd, 'sync', ...scope)
  expect(readdirSync(records)).toEqual([])
})

test('a copy path linked to a file stops before Atlas reads through it', () => {
  const { cwd, flags, copy } = installedCopy('project')
  const target = join(cwd, 'file')
  renameSync(copy, join(cwd, 'copy-aside'))
  writeFileSync(target, content)
  symlinkSync(target, copy, 'file')

  const sync = run(cwd, 'sync', ...flags)
  const doctor = run(cwd, 'doctor', ...flags)

  expect(sync.code).toBe(1)
  const message = `Skill destination "${shownPath(copy)}" must be a real directory. Replace the link before running Atlas.`
  expect(sync.stderr).toContain(message)
  expect(doctor.stdout).toContain(message)
  expect(doctor.stdout).not.toContain('changed during reconciliation')
  expect(doctor.code).toBe(1)
  expect(sync.stderr + doctor.stdout + doctor.stderr).not.toContain('ENOTDIR')
  expect(lstatSync(copy).isSymbolicLink()).toBe(true)
  expect(readFileSync(target, 'utf8')).toBe(content)
})

const probe = fixture()
writeFileSync(join(probe, 'probe'), '')

test.skipIf(!existsSync(join(probe, 'Probe')))(
  'a case-only host folder rename still reports the file in user scope',
  () => {
    const { cwd, root, flags, host, base, copy } = installedCopy('user')
    const renamed = join(host, 'Skills')
    renameSync(copy, join(root, 'copy-aside'))
    renameSync(base, renamed)
    const blocked = join(realpathSync(base), 'review-check')
    writeFileSync(blocked, content)

    expectBlocked(
      cwd,
      flags,
      `A file occupies the ${blocked === copy ? 'recorded ' : ''}skill copy path ${shownPath(blocked)}. Move the file aside.`,
      `atlas sync --scope user --home ${shellArgument(root)}`,
    )

    const aside = join(root, 'file-aside')
    renameSync(blocked, aside)
    successWithWarnings(cwd, 'sync', ...flags)

    expect(readFileSync(join(blocked, 'SKILL.md'), 'utf8')).toBe(instructions)
    expect(readFileSync(aside, 'utf8')).toBe(content)
  },
)

test('sync writes stale guidance while a file blocks the skill', () => {
  const { cwd, root, copy, records } = installedCopy('project')
  const before = records.map((file) => readFileSync(file))
  const guidance = join(root, 'AGENTS.md')
  const stale = readFileSync(guidance, 'utf8')
  const rule = 'Rebuild this guidance when skill planning fails.'
  writeFileSync(join(root, '.atlas/rules/project.md'), rule + '\n')
  renameSync(copy, join(root, 'copy-aside'))
  writeFileSync(copy, content)

  const dry = run(cwd, 'sync', '--dry-run')
  expect(dry.code).toBe(1)
  expect(readFileSync(guidance, 'utf8')).toBe(stale)

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  expect(readFileSync(guidance, 'utf8')).toContain(rule)

  expect(sync.stderr).toContain(
    `A file occupies the recorded skill copy path ${shownPath(copy)}. Move the file aside. Then run atlas sync.`,
  )

  expect(sync.stderr).not.toContain('did not sync')
  expect(sync.stderr).not.toContain('Fix the skill')
  expect(readFileSync(copy, 'utf8')).toBe(content)
  expect(records.map((file) => readFileSync(file))).toEqual(before)
})

test.each(['project', 'user', 'linked user', 'lock only', 'one host'] as const)(
  'removal and its dry run report a file at the copy path in %s',
  (layout) => {
    const user = layout === 'user' || layout === 'linked user'

    const { cwd, root, flags, copy, records } = installedCopy(
      user ? 'user' : 'project',
      layout === 'linked user',
    )

    if (layout === 'lock only')
      writeFileSync(records[0]!, '{"schema":1,"skills":{}}\n')

    const before = records.map((file) => readFileSync(file))
    renameSync(copy, join(root, 'copy-aside'))
    writeFileSync(copy, content)

    const hosts = layout === 'one host' ? ['--host', 'claude'] : []

    for (const options of [[], ['--dry-run']]) {
      const result = run(
        cwd,
        'skill',
        'remove',
        'review-check',
        ...flags,
        ...hosts,
        ...options,
      )

      expect(result.code).toBe(1)
      expect(result.stderr).not.toContain('ENOTDIR')

      const scope = user ? ` --scope user --home ${shellArgument(root)}` : ''
      const host = layout === 'one host' ? ' --host claude' : ''
      const remove = `atlas skill remove review-check${host}${scope}`

      expect(result.stderr).toContain(
        `A file occupies the recorded skill copy path ${shownPath(copy)}. Move the file aside. Then run ${remove}.`,
      )
    }

    expect(readFileSync(copy, 'utf8')).toBe(content)
    expect(records.map((file) => readFileSync(file))).toEqual(before)
  },
)

test('a first-time add tells the user to rerun the original command', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  mkdirSync(join(cwd, '.claude/skills'), { recursive: true })
  const copy = join(cwd, '.claude/skills/review-check')
  writeFileSync(copy, content)

  const args = ['skill', 'add', './review-check', '--host', 'claude']
  const result = run(cwd, ...args)
  expect(result.code).toBe(1)

  expect(result.stderr).toContain(
    `A file occupies the skill copy path ${shownPath(copy)}. Move the file aside. Then run the command again.`,
  )

  expect(result.stderr).not.toContain('atlas sync')
  expect(readFileSync(copy, 'utf8')).toBe(content)

  renameSync(copy, join(cwd, 'file-aside'))
  success(cwd, ...args)
  expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(instructions)
})

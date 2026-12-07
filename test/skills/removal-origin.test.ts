import { join } from 'node:path'
import {
  cpSync,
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
import { childEnvironment } from '../support/child-environment.ts'
import {
  diagnosticRow,
  folderDeleteCommand,
  homesSupport,
  linkDeleteCommand,
  shellArgument,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test, homeTest } = homesSupport

const {
  fixture,
  homeFixture,
  localSkill,
  run,
  instructions,
  selectProjectHosts,
} = skillsSupport

const { expectNoOutput, success, successWithWarnings } = skillsSupport

const marker = '.atlas-skill.json'

function json(path: string) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

// A folder the user made, identical to the skill, that skill add adopts.
function userFolder(base: string) {
  const folder = join(base, 'review-check')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'SKILL.md'), instructions)

  return folder
}

// A clone holds the committed files and none of this machine's state.
function clone(cwd: string) {
  const copy = fixture()

  for (const path of [
    'atlas.json',
    'atlas.lock.json',
    'AGENTS.md',
    'CLAUDE.md',
    'atlas.skills.json',
    'atlas.skills.lock.json',
    'review-check',
    '.agents',
    '.claude',
  ])
    if (existsSync(join(cwd, path)))
      cpSync(join(cwd, path), join(copy, path), { recursive: true })

  mkdirSync(join(copy, '.atlas'))

  return copy
}

// The command a test run prints, which has no git on PATH.
const command = (path: string) =>
  `\nTo delete it, run:\n  ${folderDeleteCommand(path)}`

const unmarked = 'Removed the .atlas-skill.json file that Atlas added to it.'

test('skill add writes the 0.2.0 marker form for adopted and created copies', () => {
  const cwd = fixture()
  const adopted = userFolder(join(cwd, '.agents/skills'))
  localSkill(cwd)
  success(cwd, 'init')

  const added = success(
    cwd,
    ...[
      'skill',
      'add',
      './review-check',
      '--host',
      'codex',
      '--host',
      'claude',
    ],
  )

  expect(added.stdout).toContain('adopt:')

  for (const folder of [adopted, join(cwd, '.claude/skills/review-check')])
    expect(Object.keys(json(join(folder, marker))).sort()).toEqual([
      'sha256',
      'source',
    ])
})

// Before this rule, a clone deleted a committed copy whose route the lock
// listed. Commits copy the marker and the lock, so the clone now keeps every
// copy and prints the command that deletes it.
test.each([false, true])(
  'a clone keeps every committed copy, adopted or created, and prints its delete command (synced: %p)',
  (synced) => {
    const cwd = fixture()
    userFolder(join(cwd, '.agents/skills'))
    localSkill(cwd)
    success(cwd, 'init')

    success(
      cwd,
      ...[
        'skill',
        'add',
        './review-check',
        '--host',
        'codex',
        '--host',
        'claude',
      ],
    )

    const copy = clone(cwd)

    if (synced) success(copy, 'sync')

    const removed = successWithWarnings(copy, 'skill', 'remove', 'review-check')

    // Sync records a copy without a record of this machine as adopted.
    const reason = synced
      ? 'it existed before Atlas adopted it'
      : 'this machine has no record that Atlas created it'

    for (const dir of ['.agents', '.claude']) {
      const folder = join(copy, dir, 'skills/review-check')

      expect(removed.stderr).toContain(
        `Kept skill copy at ${shownPath(folder)} because ${reason}. ${unmarked}${command(folder)}`,
      )

      expect(readdirSync(folder)).toEqual(['SKILL.md'])
    }

    expectNoOutput(removed, 'Removed skill copy')
  },
)

// Before this rule, sync in a clone recorded a listed copy as created, so a
// host change deleted it.
test.skipIf(!Bun.which('git'))(
  'a clone gets the same git rm advice from sync, its dry run and doctor',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    success(cwd, 'init')

    success(
      cwd,
      'skill',
      'add',
      './review-check',
      '--host',
      'codex',
      '--host',
      'claude',
    )

    const copied = clone(cwd)

    cpSync(join(cwd, '.atlas/rules'), join(copied, '.atlas/rules'), {
      recursive: true,
    })

    const relative = '.agents/skills/review-check'

    const git = (...args: string[]) => {
      const result = Bun.spawnSync(
        [
          'git',
          '-c',
          'user.name=Atlas Test',
          '-c',
          'user.email=atlas@example.invalid',
          '-c',
          'commit.gpgsign=false',
          ...args,
        ],
        { env: childEnvironment({}), cwd: copied },
      )

      expect(result.stderr.toString(), args.join(' ')).not.toContain('fatal:')
      expect(result.exitCode).toBe(0)
    }

    git('init')
    git('add', '--', relative)
    git('commit', '-m', 'Commit the skill copy')
    selectProjectHosts(copied, ['claude'])

    for (const args of [['doctor'], ['sync', '--dry-run'], ['sync']]) {
      const result = Bun.spawnSync(
        [process.execPath, skillsSupport.cli, ...args],
        {
          cwd: copied,
          env: childEnvironment({ CODEX_HOME: '', COPILOT_HOME: '' }),
        },
      )

      expect(
        result.exitCode,
        result.stdout.toString() + result.stderr.toString(),
      ).toBe(0)

      expect(result.stdout.toString() + result.stderr.toString()).toContain(
        `To delete it, run:\n  git rm -r ${shellArgument(join(copied, relative))}`,
      )
    }

    expect(existsSync(join(copied, relative, 'SKILL.md'))).toBe(true)
  },
)

test.each(['missing', 'edited', 'foreign'])(
  'skill removal and retirement give no delete command in a clone when the marker is %s',
  (kind) => {
    const { cwd } = skillsSupport.installedCopy('project')

    const copied = clone(cwd)
    const folder = join(copied, '.claude/skills/review-check')
    const file = join(folder, marker)

    if (kind === 'missing') {
      rmSync(file)
    } else {
      const ownership = json(file)

      if (kind === 'foreign') ownership.source = './other-source'

      writeFileSync(file, JSON.stringify(ownership, null, 2) + '\n')
    }

    writeFileSync(join(folder, 'notes.md'), 'User notes.\n')
    selectProjectHosts(copied, ['codex'])
    const retiring = clone(copied)

    const removed = successWithWarnings(
      copied,
      'skill',
      'remove',
      'review-check',
    )

    const reason = 'this machine has no record that Atlas created it'
    expect(removed.stderr).toContain(reason)
    expectNoOutput(removed, 'To delete')

    const doctor = run(retiring, 'doctor')
    expectNoOutput(doctor, 'To delete')
    expectNoOutput(doctor, 'install record shows that Atlas created it')

    if (kind !== 'missing') expect(doctor.stdout).toContain(reason)

    const preview = successWithWarnings(retiring, 'sync', '--dry-run')
    const synced = successWithWarnings(retiring, 'sync')
    expect(preview.stderr).toContain(reason)
    expect(synced.stderr).toContain(reason)

    for (const result of [preview, synced]) {
      expectNoOutput(result, 'To delete')
    }

    for (const project of [copied, retiring]) {
      expect(
        readFileSync(
          join(project, '.claude/skills/review-check/notes.md'),
          'utf8',
        ),
      ).toBe('User notes.\n')
    }
  },
)

test('a host change after a clone keeps the committed copy and prints its delete command', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')

  success(
    cwd,
    ...[
      'skill',
      'add',
      './review-check',
      '--host',
      'codex',
      '--host',
      'claude',
    ],
  )

  const copy = clone(cwd)
  success(copy, 'sync')
  const path = join(copy, 'atlas.skills.json')
  const manifest = json(path)
  manifest.skills['review-check'].hosts = ['claude']
  writeFileSync(path, JSON.stringify(manifest))
  const synced = successWithWarnings(copy, 'sync')
  const folder = join(copy, '.agents/skills/review-check')

  expect(synced.stderr).toContain(
    `Left recorded skill copy at ${shownPath(folder)} because it was adopted.${command(folder)}`,
  )

  expect(existsSync(join(folder, 'SKILL.md'))).toBe(true)
  const doctor = run(copy, 'doctor')
  expect(doctor.code).toBe(0)

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      `.agents/skills/review-check/${marker}`,
      `Skill copy "review-check" holds an Atlas ownership file, but the skill is not selected for this folder.`,
    ),
  )

  expect(doctor.stdout).toContain(command(folder))
})

test.each(['listed', 'no paths', 'empty paths'])(
  'skill remove keeps a user folder with a copied marker and lock (%s)',
  (form) => {
    const original = fixture()
    localSkill(original)
    success(original, 'init')
    success(original, 'skill', 'add', './review-check', '--host', 'codex')

    const cwd = fixture()
    localSkill(cwd)
    const folder = userFolder(join(cwd, '.agents/skills'))
    success(cwd, 'init')

    cpSync(
      join(original, '.agents/skills/review-check', marker),
      join(folder, marker),
    )

    cpSync(join(original, 'atlas.skills.json'), join(cwd, 'atlas.skills.json'))
    const lock = json(join(original, 'atlas.skills.lock.json'))
    const entry = lock.skills['review-check']

    if (form === 'no paths') delete entry.paths
    if (form === 'empty paths') entry.paths = []

    writeFileSync(join(cwd, 'atlas.skills.lock.json'), JSON.stringify(lock))
    const removed = successWithWarnings(cwd, 'skill', 'remove', 'review-check')

    expect(removed.stderr).toContain(
      `Kept skill copy at ${shownPath(folder)} because this machine has no record that Atlas created it. ${unmarked}${command(folder)}`,
    )

    expect(readdirSync(folder)).toEqual(['SKILL.md'])
    expect(readFileSync(join(folder, 'SKILL.md'), 'utf8')).toBe(instructions)
  },
)

test.each([false, true])(
  'skill remove keeps a replacement folder that copies the marker of a copy Atlas created (synced: %p)',
  (synced) => {
    const cwd = fixture()
    localSkill(cwd)
    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    const folder = join(cwd, '.agents/skills/review-check')
    const ownership = readFileSync(join(folder, marker), 'utf8')
    renameSync(folder, join(cwd, 'previous'))
    userFolder(join(cwd, '.agents/skills'))
    writeFileSync(join(folder, marker), ownership)

    // Sync records the replacement as adopted, because this machine's record
    // names another folder.
    if (synced) success(cwd, 'sync')

    const removed = successWithWarnings(cwd, 'skill', 'remove', 'review-check')

    const reason = synced
      ? 'it existed before Atlas adopted it'
      : 'it is not the folder this machine recorded'

    // The marker holds the bytes Atlas writes, so removal deletes it.
    expect(removed.stderr).toContain(`because ${reason}. ${unmarked}`)

    expect(removed.stderr).toContain(command(folder))

    expect(readdirSync(folder)).toEqual(['SKILL.md'])
  },
)

test.each(['missing', 'stale'])(
  'skill remove with a %s lock entry keeps the adopted folder',
  (kind) => {
    const cwd = fixture()
    const folder = userFolder(join(cwd, '.agents/skills'))
    localSkill(cwd)
    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    const path = join(cwd, 'atlas.skills.lock.json')
    const lock = json(path)

    if (kind === 'missing') delete lock.skills['review-check']
    else lock.skills['review-check'].selection = 'a'.repeat(64)

    writeFileSync(path, JSON.stringify(lock))
    const first = successWithWarnings(cwd, 'skill', 'remove', 'review-check')

    expect(first.stderr).toContain(
      'because it existed before Atlas adopted it.',
    )

    expect(first.stderr).toContain(unmarked)
    expect(readdirSync(folder)).toEqual(['SKILL.md'])

    expect(
      success(cwd, 'skill', 'add', './review-check', '--host', 'codex').stdout,
    ).toContain('adopt:')

    successWithWarnings(cwd, 'skill', 'remove', 'review-check')
    expect(readdirSync(folder)).toEqual(['SKILL.md'])
    expect(readFileSync(join(folder, 'SKILL.md'), 'utf8')).toBe(instructions)
  },
)

homeTest(
  'skill remove --host keeps an adopted copy that a linked host still reads',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const scope = ['--scope', 'user', '--home', home]
    const folder = userFolder(join(home, '.agents/skills'))
    localSkill(cwd)
    success(cwd, 'init', ...scope)

    success(
      cwd,
      ...['skill', 'add', join(cwd, 'review-check'), ...scope],
      ...['--host', 'codex', '--host', 'claude'],
    )

    renameSync(join(home, '.claude/skills'), join(home, 'previous-claude'))

    symlinkSync(
      join(home, '.agents/skills'),
      join(home, '.claude/skills'),
      'dir',
    )

    const removed = successWithWarnings(
      cwd,
      ...['skill', 'remove', 'review-check', '--host', 'codex', ...scope],
    )

    // Claude still reads the copy, so it keeps its marker.
    expect(removed.stderr).toContain('because other selected hosts read it.')
    expect(readdirSync(folder).sort()).toEqual([marker, 'SKILL.md'])

    // The Claude record names the folder that the link replaced, so nothing
    // shows that Atlas created the folder Claude reads now.
    successWithWarnings(cwd, 'sync', ...scope)

    const all = successWithWarnings(
      cwd,
      'skill',
      'remove',
      'review-check',
      ...scope,
    )

    expect(all.stderr).toContain(
      'because this machine has no record that Atlas created it.',
    )

    expect(readdirSync(folder)).toEqual(['SKILL.md'])
  },
)

test("this machine's install record decides whether Atlas created a copy", () => {
  // The record says Atlas adopted the copy.
  const adopted = fixture()
  const folder = userFolder(join(adopted, '.agents/skills'))
  localSkill(adopted)
  success(adopted, 'init')
  success(adopted, 'skill', 'add', './review-check', '--host', 'codex')
  const kept = successWithWarnings(adopted, 'skill', 'remove', 'review-check')
  expect(kept.stderr).toContain('because it existed before Atlas adopted it.')
  expect(readdirSync(folder)).toEqual(['SKILL.md'])

  // The record says Atlas installed the copy.
  const installed = fixture()
  localSkill(installed)
  success(installed, 'init')
  success(installed, 'skill', 'add', './review-check', '--host', 'codex')
  success(installed, 'skill', 'remove', 'review-check')
  expect(existsSync(join(installed, '.agents/skills/review-check'))).toBe(false)

  // Without the record, the same copy stays.
  const unrecorded = fixture()
  localSkill(unrecorded)
  success(unrecorded, 'init')
  success(unrecorded, 'skill', 'add', './review-check', '--host', 'codex')
  rmSync(join(unrecorded, '.atlas/skill-installs.json'))

  const left = successWithWarnings(
    unrecorded,
    'skill',
    'remove',
    'review-check',
  )

  expect(left.stderr).toContain(
    'because this machine has no record that Atlas created it.',
  )

  expect(
    existsSync(join(unrecorded, '.agents/skills/review-check/SKILL.md')),
  ).toBe(true)
})

test('skill remove leaves a marker whose bytes differ from the file Atlas writes', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  const folder = join(cwd, '.agents/skills/review-check')

  const edited =
    JSON.stringify({ ...json(join(folder, marker)), adopted: true }) + '\n'

  writeFileSync(join(folder, marker), edited)
  const removed = successWithWarnings(cwd, 'skill', 'remove', 'review-check')

  expect(removed.stderr).toContain(
    `The ${marker} file of the skill copy at ${shownPath(folder)} differs from the file Atlas writes for this copy. Atlas keeps the copy.${command(folder)}`,
  )

  expect(readFileSync(join(folder, marker), 'utf8')).toBe(edited)
})

// A source path with U+FFFD gives a marker whose bytes an invalid byte can
// replace without changing the decoded text.
test.each([false, true])(
  'skill remove compares the raw marker bytes (adopted: %p)',
  (adopted) => {
    const cwd = fixture()
    const source = join(cwd, 'source-�')
    renameSync(localSkill(cwd), source)

    if (adopted) userFolder(join(cwd, '.agents/skills'))

    success(cwd, 'init')
    success(cwd, 'skill', 'add', './source-�', '--host', 'codex')
    const folder = join(cwd, '.agents/skills/review-check')
    const file = join(folder, marker)
    const bytes = readFileSync(file)
    const at = bytes.indexOf(Buffer.from('�'))
    expect(at).toBeGreaterThan(-1)

    const edited = Buffer.concat([
      bytes.subarray(0, at),
      Buffer.from([0xff]),
      bytes.subarray(at + 3),
    ])

    writeFileSync(file, edited)
    expect(readFileSync(file, 'utf8')).toBe(bytes.toString('utf8'))
    const removed = successWithWarnings(cwd, 'skill', 'remove', 'review-check')

    expect(removed.stderr).toContain(
      adopted
        ? `because it existed before Atlas adopted it. Left its ${marker} file because it differs from the file Atlas writes for this copy.`
        : `differs from the file Atlas writes for this copy.`,
    )

    expect(readFileSync(file).equals(edited)).toBe(true)
    expect(readFileSync(join(folder, 'SKILL.md'), 'utf8')).toBe(instructions)
  },
)

// The user replaced the copy Atlas recorded with a link to a folder of their
// own and moved the skill to Claude. The advice deletes only the link, so
// pasting it keeps that folder.
test.each(['recorded', 'unrecorded'])(
  'skill remove gives a command that deletes only a link at a %s copy path',
  (record) => {
    const cwd = fixture()
    localSkill(cwd)
    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    const folder = join(cwd, '.agents/skills/review-check')
    renameSync(folder, join(cwd, 'previous'))
    const mine = join(cwd, 'mine')
    mkdirSync(mine)
    writeFileSync(join(mine, 'notes.md'), 'Mine.\n')
    symlinkSync(mine, folder, 'dir')
    selectProjectHosts(cwd, ['claude'])

    if (record === 'unrecorded') {
      rmSync(join(cwd, '.atlas/skill-installs.json'))
    }

    const reason =
      record === 'recorded'
        ? 'it is not the folder this machine recorded'
        : 'this machine has no record that Atlas created it'

    const removed = successWithWarnings(cwd, 'skill', 'remove', 'review-check')

    expect(removed.stderr).toContain(
      `Kept skill copy at ${shownPath(folder)} because ${reason}.\nTo delete the link, run:\n  ${linkDeleteCommand(folder)}`,
    )

    if (process.platform === 'win32') return

    const command = removed.stderr.match(/run:\n {2}(rm [^\n]+)/)![1]!

    expect(
      Bun.spawnSync(['/bin/sh', '-c', command], {
        env: childEnvironment({}),
        cwd,
      }).exitCode,
    ).toBe(0)

    expect(existsSync(folder)).toBe(false)
    expect(readFileSync(join(mine, 'notes.md'), 'utf8')).toBe('Mine.\n')
  },
)

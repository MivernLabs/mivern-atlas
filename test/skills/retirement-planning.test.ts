import { dirname, join } from 'node:path'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  realpathSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  folderDeleteCommand,
  homesSupport,
  shownPath,
  skillsSupport,
  withoutAccess,
} from '../support/index.ts'

const { test } = homesSupport
const { installedCopy, instructions, run } = skillsSupport

function selectCodex(
  cwd: string,
  records: readonly string[],
  userRoot?: string,
): void {
  if (userRoot !== undefined) {
    mkdirSync(join(userRoot, '.codex'))
    skillsSupport.success(cwd, 'sync', '--scope', 'user', '--home', userRoot)
  }

  const manifest = records[0]!
  const state = JSON.parse(readFileSync(manifest, 'utf8'))
  state.skills['review-check'].hosts = ['codex']
  writeFileSync(manifest, JSON.stringify(state))
}

test('doctor reports retirement of an unmarked replacement with sync advice', () => {
  const { cwd, copy, records } = installedCopy('project')
  selectCodex(cwd, records)
  const aside = join(cwd, 'copy-aside')
  renameSync(copy, aside)
  mkdirSync(copy)
  const replacement = join(copy, 'SKILL.md')
  writeFileSync(replacement, instructions + '\nReplacement.\n')

  const doctor = run(cwd, 'doctor')
  const sync = run(cwd, 'sync')
  const reason = 'the retired skill install record'

  expect(sync.code).toBe(0)

  expect(sync.stderr).toContain(
    `Dropped the retired skill install record and left the unmarked folder at ${shownPath(realpathSync(copy))} in place.`,
  )

  expect(doctor.code).toBe(0)

  expect(doctor.stdout).toContain(
    'drops the retired skill install record and leaves the unmarked folder in place.',
  )

  expect(doctor.stdout).toContain(
    'has no Atlas ownership file. The skill is no longer selected for this folder.',
  )

  for (const result of [doctor.stdout, sync.stderr]) {
    expect(result).toContain(
      'Back up the unmarked folder before moving or deleting it.',
    )

    expect(result).not.toContain(folderDeleteCommand(copy))
  }

  expect(readFileSync(replacement, 'utf8')).toEndWith('Replacement.\n')
  expect(existsSync(join(aside, 'SKILL.md'))).toBe(true)
  expect(run(cwd, 'sync').stderr).not.toContain(reason)
})

test('doctor and sync advise backing up a marked replacement with edits', () => {
  const { cwd, copy, records } = installedCopy('project')
  selectCodex(cwd, records)
  const aside = join(cwd, 'copy-aside')
  renameSync(copy, aside)
  mkdirSync(copy)

  const markerFile = '.atlas-skill.json'
  writeFileSync(join(copy, markerFile), readFileSync(join(aside, markerFile)))
  writeFileSync(join(copy, 'SKILL.md'), instructions + '\nReplacement edits.\n')

  const doctor = run(cwd, 'doctor')
  const dry = run(cwd, 'sync', '--dry-run')
  const sync = run(cwd, 'sync')
  const advice = `Back it up before you delete it.\nTo delete it, run:\n  ${folderDeleteCommand(copy)}`

  expect([doctor.code, dry.code, sync.code]).toEqual([0, 0, 0])

  for (const message of [doctor.stdout, dry.stderr, sync.stderr]) {
    expect(message).toContain('it is not the folder this machine recorded.')
    expect(message).toContain(advice)
  }

  expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toEndWith(
    'Replacement edits.\n',
  )
})

test.each([
  ['user', 'file'],
  ['user', 'link'],
  ['project', 'file'],
  ['project', 'link'],
] as const)(
  'retirement skips a %s host folder replaced by a %s',
  (scope, kind) => {
    const { cwd, root, flags, base, records } = installedCopy(scope)
    selectCodex(cwd, records, scope === 'user' ? root : undefined)
    renameSync(base, join(root, 'skills-aside'))
    const file = kind === 'link' ? join(root, 'user-file') : base
    writeFileSync(file, 'Keep this file.\n')

    if (kind === 'link') symlinkSync(file, base, 'file')

    const doctor = run(cwd, 'doctor', ...flags)
    const sync = run(cwd, 'sync', ...flags)

    expect([doctor.code, sync.code]).toEqual([0, 0])
    expect(doctor.stdout).toContain('its recorded route changed')
    expect(sync.stderr).toContain('its recorded route changed')
    expect(readFileSync(base, 'utf8')).toBe('Keep this file.\n')
    expect(lstatSync(base).isSymbolicLink()).toBe(kind === 'link')

    expect(
      existsSync(join(root, '.agents', 'skills', 'review-check', 'SKILL.md')),
    ).toBe(true)

    expect(run(cwd, 'sync', ...flags).stderr).not.toContain(
      'its recorded route changed',
    )
  },
)

test.each(['elsewhere', 'back'] as const)(
  'doctor and sync describe the old copy after the host folder is moved and linked %s',
  (where) => {
    const { cwd, root, flags, base, records } = installedCopy('user')
    const moved = join(root, 'skills-aside')

    if (where === 'back') {
      selectCodex(cwd, records, root)
      skillsSupport.success(cwd, 'sync', ...flags)
      const agents = join(root, '.agents', 'skills')
      renameSync(agents, moved)
      symlinkSync(moved, agents, 'dir')
    } else {
      const empty = join(root, 'empty-skills')
      renameSync(base, moved)
      mkdirSync(empty)
      symlinkSync(empty, base, 'dir')
    }

    const doctor = run(cwd, 'doctor', ...flags)
    const sync = run(cwd, 'sync', ...flags)

    expect([doctor.code, sync.code]).toEqual([0, 0])
    const movedCopy = join(realpathSync(moved), 'review-check')

    const expected =
      where === 'back'
        ? `Atlas found the recorded copy at ${shownPath(movedCopy)}.`
        : 'Atlas can no longer reach the recorded skill copy.'

    expect(doctor.stdout).toContain(expected)
    expect(sync.stderr).toContain(expected)

    if (where === 'back') {
      const path = shownPath(movedCopy)
      expect(doctor.stdout.split(path)).toHaveLength(2)
    }

    expect(existsSync(join(movedCopy, 'SKILL.md'))).toBe(true)
  },
)

test('a second recorded route to the same destination does not hide a removable copy', () => {
  const { cwd, base, copy, records } = installedCopy('project')
  selectCodex(cwd, records)
  mkdirSync(join(cwd, '.kiro'))
  symlinkSync(base, join(cwd, '.kiro', 'skills'), 'dir')

  // A portable lock route can share a destination with this machine's receipt.
  const lock = records[1]!
  const state = JSON.parse(readFileSync(lock, 'utf8'))

  state.skills['review-check'].paths = [
    {
      requested: '.kiro/skills/review-check',
      destination: '.claude/skills/review-check',
    },
  ]

  writeFileSync(lock, JSON.stringify(state))

  const doctor = run(cwd, 'doctor')
  const sync = run(cwd, 'sync')
  expect([doctor.code, sync.code]).toEqual([0, 0])
  expect(doctor.stdout).toContain('moves or removes it.')
  for (const message of [doctor.stdout, sync.stderr])
    expect(message).not.toContain(
      'Atlas can no longer reach the recorded skill copy.',
    )

  expect(sync.stdout).toContain(
    `Removed obsolete skill copy at ${shownPath(join(realpathSync(dirname(copy)), 'review-check'))}.`,
  )

  expect(existsSync(copy)).toBe(false)
})

test('two unchanged routes to a retired copy plan one removal', () => {
  const { cwd, root, flags, copy, records } = installedCopy('user', true)

  mkdirSync(join(root, '.codex'))
  mkdirSync(join(root, '.kiro'))
  skillsSupport.success(cwd, 'sync', ...flags)

  const manifest = records[0]!
  const selections = JSON.parse(readFileSync(manifest, 'utf8'))
  selections.skills['review-check'].hosts = ['kiro']
  writeFileSync(manifest, JSON.stringify(selections))

  const lock = records[1]!
  const state = JSON.parse(readFileSync(lock, 'utf8'))

  state.skills['review-check'].paths = [
    {
      requested: '.agents/skills/review-check',
      destination: '.agents/skills/review-check',
    },
  ]

  writeFileSync(lock, JSON.stringify(state))

  const doctor = run(cwd, 'doctor', ...flags)
  const dry = run(cwd, 'sync', '--dry-run', ...flags)
  const sync = run(cwd, 'sync', ...flags)

  expect([doctor.code, dry.code, sync.code]).toEqual([0, 0, 0])
  expect(doctor.stdout.split('moves or removes it.')).toHaveLength(2)

  expect(dry.stdout.split('Would remove obsolete skill copy at')).toHaveLength(
    2,
  )

  expect(sync.stdout.split('Removed obsolete skill copy at')).toHaveLength(2)
  expect(existsSync(copy)).toBe(false)
})

test.each(['kiro', 'antigravity'] as const)(
  'doctor prefers the removable route after an inactive %s route to the same copy',
  (inactive) => {
    const { cwd, root, flags, records, copy } = installedCopy(
      'user',
      inactive === 'antigravity',
    )

    selectCodex(cwd, records, root)

    if (inactive === 'antigravity') {
      mkdirSync(join(root, '.kiro'))
      const manifest = records[0]!
      const selections = JSON.parse(readFileSync(manifest, 'utf8'))
      selections.skills['review-check'].hosts = ['kiro']
      writeFileSync(manifest, JSON.stringify(selections))
    }

    rmSync(join(root, '.atlas', 'atlas.json'))

    const receipts = records[2]!
    const state = JSON.parse(readFileSync(receipts, 'utf8'))
    const copies = state.skills['review-check']

    copies.unshift({
      ...copies[0],
      requested:
        inactive === 'kiro'
          ? '.kiro/skills/review-check'
          : '.gemini/config/skills/review-check',
    })

    writeFileSync(receipts, JSON.stringify(state))

    const doctor = run(cwd, 'doctor', ...flags)
    const sync = run(cwd, 'sync', ...flags)

    expect([doctor.code, sync.code]).toEqual([0, 0])
    expect(sync.stdout).toContain('Removed obsolete skill copy at')
    expect(doctor.stdout).toContain('moves or removes it.')

    expect(doctor.stdout).not.toContain(
      'Skipped recorded skill path because no selected host on this machine uses it.',
    )

    expect(existsSync(copy)).toBe(false)
  },
)

test('doctor and sync report one kept folder for two intact routes', () => {
  const { cwd, root, flags, records, copy } = installedCopy('user', true)
  mkdirSync(join(root, '.codex'))
  mkdirSync(join(root, '.kiro'))
  skillsSupport.success(cwd, 'sync', ...flags)

  const manifest = records[0]!
  const selections = JSON.parse(readFileSync(manifest, 'utf8'))
  selections.skills['review-check'].hosts = ['kiro']
  writeFileSync(manifest, JSON.stringify(selections))

  const lock = records[1]!
  const state = JSON.parse(readFileSync(lock, 'utf8'))

  state.skills['review-check'].paths = [
    {
      requested: '.agents/skills/review-check',
      destination: '.agents/skills/review-check',
    },
  ]

  writeFileSync(lock, JSON.stringify(state))
  writeFileSync(join(copy, 'SKILL.md'), instructions + '\nEdited.\n')

  const doctor = run(cwd, 'doctor', ...flags)
  const sync = run(cwd, 'sync', ...flags)

  expect([doctor.code, sync.code]).toEqual([0, 0])

  for (const message of [doctor.stdout, sync.stderr]) {
    expect(message).toContain('it has local edits')

    expect(message).not.toContain(
      'this machine has no record that Atlas created it',
    )

    expect(message.split(folderDeleteCommand(copy))).toHaveLength(2)
  }
})

test('doctor gives backup advice when an edited copy loses its marker', () => {
  const { cwd, records, copy } = installedCopy('project')
  selectCodex(cwd, records)
  rmSync(join(copy, '.atlas-skill.json'))
  writeFileSync(join(copy, 'SKILL.md'), instructions + '\nEdited.\n')

  const doctor = run(cwd, 'doctor')
  const sync = run(cwd, 'sync')

  expect([doctor.code, sync.code]).toEqual([0, 0])

  expect(sync.stderr).toContain(
    'it has local edits or its ownership could not be verified',
  )

  expect(doctor.stdout).toContain(
    `it has local edits or its ownership could not be verified. Back it up before you delete it.\nTo delete it, run:\n  ${folderDeleteCommand(copy)}`,
  )
})

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'doctor and sync describe an unsearchable replacement without guessing its marker status',
  () => {
    const { cwd, root, flags, records, copy } = installedCopy('user')
    selectCodex(cwd, records, root)
    rmSync(join(root, '.atlas', 'atlas.json'))
    renameSync(copy, join(root, 'copy-aside'))
    mkdirSync(copy)
    writeFileSync(join(copy, 'SKILL.md'), instructions)
    writeFileSync(join(copy, '.atlas-skill.json'), '{}\n')

    withoutAccess(copy, () => {
      const doctor = run(cwd, 'doctor', ...flags)
      const sync = run(cwd, 'sync', ...flags)
      expect([doctor.code, sync.code]).toEqual([0, 0])

      for (const message of [doctor.stdout, sync.stderr]) {
        expect(message).toContain('Atlas cannot read the folder.')
        expect(message).not.toContain('ownership file')
        expect(message).not.toContain('unmarked folder')
        expect(message).not.toContain('To delete')
      }
    })
  },
)

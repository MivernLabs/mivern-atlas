import { dirname, join } from 'node:path'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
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
  const reason = 'it is not the folder this machine recorded'

  expect(sync.code).toBe(0)
  expect(sync.stderr).toContain(reason)
  expect(doctor.code).toBe(0)

  expect(doctor.stdout).toContain(
    `drops the install record and leaves the folder in place because ${reason}.`,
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
  const { cwd, copy, records } = installedCopy('project')
  selectCodex(cwd, records)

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

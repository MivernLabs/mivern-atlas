import { join } from 'node:path'
import {
  cpSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  diagnosticRow,
  homesSupport,
  shellArgument,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, localSkill, run, success, successWithWarnings, instructions } =
  skillsSupport

const add = ['skill', 'add', './review-check', '--host', 'codex']
const copyPath = '.agents/skills/review-check'
const marker = '.atlas-skill.json'

function installedSkill({
  adopted = false,
  home,
}: { adopted?: boolean; home?: string } = {}) {
  const cwd = fixture()
  const source = localSkill(cwd)
  const scope = home ? ['--scope', 'user', '--home', home] : []
  const copy = join(home ?? cwd, copyPath)
  success(cwd, 'init', ...scope)

  if (adopted) cpSync(source, copy, { recursive: true })

  success(cwd, ...add, ...scope)

  return { cwd, source, copy, scope }
}

function canCreateFileLink() {
  if (process.platform !== 'win32') return true

  const cwd = fixture()

  try {
    symlinkSync(join(cwd, 'missing'), join(cwd, 'link'), 'file')

    return true
  } catch (error) {
    // Windows can deny symlink creation without Developer Mode or the symlink privilege.
    const code = (error as NodeJS.ErrnoException).code

    if (code === 'EPERM' || code === 'EACCES') return false

    throw error
  } finally {
    homesSupport.removeFixtures()
  }
}

const fileLinks = canCreateFileLink()

for (const kind of ['directory', 'symlink', 'dangling symlink'] as const) {
  const link = kind !== 'directory'
  const testMarker = test.skipIf(link && !fileLinks)

  function replaceMarker(copy: string, source: string) {
    const file = join(copy, marker)
    const other = join(source, '..', 'other-marker.json')
    const foreignMarker = '{"source":"./other-source","sha256":"digest"}'
    unlinkSync(file)

    if (link) {
      if (kind === 'symlink') writeFileSync(other, foreignMarker)

      symlinkSync(other, file, 'file')
    } else {
      mkdirSync(file)
      writeFileSync(join(file, 'keep.txt'), 'Keep this file.')
    }

    const message = `The skill copy marker at ${shownPath(file)} is a ${link ? 'symlink' : 'directory'}.`

    const expectKept = () => {
      expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(instructions)

      if (link) {
        expect(lstatSync(file).isSymbolicLink()).toBe(true)
        expect(readlinkSync(file)).toBe(other)

        if (kind === 'symlink') {
          expect(readFileSync(other, 'utf8')).toBe(foreignMarker)
        } else {
          expect(() => lstatSync(other)).toThrow('ENOENT')
        }
      } else {
        expect(readFileSync(join(file, 'keep.txt'), 'utf8')).toBe(
          'Keep this file.',
        )
      }
    }

    return { message, expectKept }
  }

  testMarker(
    `sync and doctor warn about a selected marker replaced by a ${kind}`,
    () => {
      const { cwd, source, copy } = installedSkill()
      const { message, expectKept } = replaceMarker(copy, source)
      const record = join(cwd, '.atlas/skill-installs.json')
      const before = readFileSync(record, 'utf8')

      for (const args of [['sync', '--dry-run'], ['sync'], add]) {
        const result = successWithWarnings(cwd, ...args)
        expect(result.stdout).toContain('current:')
        expect(result.stderr).toContain(message)
        expect(readFileSync(record, 'utf8')).toBe(before)
        expectKept()
      }

      expect(success(cwd, 'doctor').stdout).toMatch(
        diagnosticRow('warn', `${copyPath}/${marker}`, message),
      )

      const file = join(copy, marker)
      const written = run(cwd, 'sync').stderr

      expect(written).toContain(
        `Delete the ${link ? 'link' : 'folder'} at ${shownPath(file)} and run atlas sync, which writes the marker again.`,
      )

      expect(written).toContain(
        `Or delete the copy at ${shownPath(copy)} and run atlas sync to install it again.`,
      )

      if (link) unlinkSync(file)
      else rmSync(file, { recursive: true })

      success(cwd, 'sync')
      expect(lstatSync(file).isFile()).toBe(true)
      success(cwd, 'sync')

      replaceMarker(copy, source)

      expect(run(cwd, 'sync').stderr).toContain(
        `Or delete the copy at ${shownPath(copy)} and run atlas sync to install it again.`,
      )

      rmSync(copy, { recursive: true })
      success(cwd, 'sync')
      expect(lstatSync(file).isFile()).toBe(true)
    },
  )

  testMarker(
    `sync and doctor keep a retiring copy with a marker replaced by a ${kind}`,
    () => {
      const { cwd, source, copy } = installedSkill()
      const { message, expectKept } = replaceMarker(copy, source)
      skillsSupport.selectProjectHosts(cwd, ['claude'])

      const doctor = success(cwd, 'doctor')

      expect(doctor.stdout).toMatch(
        diagnosticRow('warn', `${copyPath}/${marker}`, 'Skill copy'),
      )

      expect(doctor.stdout).toContain('atlas sync keeps it')
      expect(doctor.stdout).toContain(message)

      for (const args of [['sync', '--dry-run'], ['sync']]) {
        const result = successWithWarnings(cwd, ...args)

        expect(result.stderr).toContain(
          `Left obsolete skill copy at ${shownPath(copy)}`,
        )

        expect(result.stderr).toContain(message)
        expectKept()
      }

      expect(
        readFileSync(join(cwd, '.claude/skills/review-check/SKILL.md'), 'utf8'),
      ).toBe(instructions)
    },
  )

  for (const ownership of ['unrecorded', 'adopted'] as const) {
    testMarker(
      `doctor reports a kept ${ownership} retiring copy with a ${kind} marker`,
      () => {
        const { cwd, source, copy } = installedSkill({
          adopted: ownership === 'adopted',
        })

        if (ownership === 'unrecorded')
          unlinkSync(join(cwd, '.atlas/skill-installs.json'))

        const { message, expectKept } = replaceMarker(copy, source)
        skillsSupport.selectProjectHosts(cwd, ['claude'])

        const reason =
          ownership === 'unrecorded'
            ? 'this machine has no record that Atlas created it'
            : 'it was adopted'

        const description =
          'Skill copy "review-check" holds a .atlas-skill.json entry'

        const doctor = success(cwd, 'doctor')
        expect(doctor.stdout).toContain(description)
        expect(doctor.stdout).toContain(message)

        expect(doctor.stdout).toContain(
          `atlas sync keeps it because ${reason}.`,
        )

        expect(doctor.stdout).not.toContain(
          'install record shows that Atlas created it',
        )

        const next = join(cwd, '.claude/skills/review-check')
        mkdirSync(next, { recursive: true })

        writeFileSync(
          join(next, 'SKILL.md'),
          instructions + '\nLocal change.\n',
        )

        const blocked = run(cwd, 'doctor')
        expect(blocked.code).toBe(1)
        expect(blocked.stdout).toContain(description)
        expect(blocked.stdout).toContain(message)

        expect(blocked.stdout).toContain(
          `atlas sync keeps the copy because ${reason}.`,
        )

        expect(blocked.stdout).not.toContain('moves or removes it')

        expect(blocked.stdout).not.toContain(
          'install record shows that Atlas created it',
        )

        expect(run(cwd, 'sync').code).toBe(1)
        expectKept()

        renameSync(next, join(cwd, 'blocked-copy'))

        expect(successWithWarnings(cwd, 'sync').stderr).toContain(
          `because ${reason}.`,
        )

        expectKept()
      },
    )
  }

  testMarker(
    `skill remove keeps and names a ${kind} marker in a personal copy`,
    () => {
      const { cwd, source, copy, scope } = installedSkill({
        home: skillsSupport.homeFixture(),
      })

      const { message, expectKept } = replaceMarker(copy, source)

      const remove = successWithWarnings(
        cwd,
        'skill',
        'remove',
        'review-check',
        ...scope,
      )

      expect(remove.stderr).toContain(message)
      expect(remove.stderr).not.toContain('Left its .atlas-skill.json file')
      expectKept()
    },
  )
}

test('a replacement folder needs its own proof even with the pinned skill files', () => {
  const { cwd, source, copy } = installedSkill()
  renameSync(copy, join(cwd, 'original-copy'))
  cpSync(source, copy, { recursive: true })
  const file = join(copy, marker)
  mkdirSync(file)

  const message = `The skill copy marker at ${shownPath(file)} is a directory.`
  const sync = run(cwd, 'sync')
  const doctor = run(cwd, 'doctor')

  expect(sync.code).toBe(1)
  expect(doctor.code).toBe(1)
  expect(sync.stderr).toContain(message)
  expect(doctor.stdout).toContain(message)
  expect(lstatSync(file).isDirectory()).toBe(true)

  const step = `Move the copy at ${shownPath(copy)} aside, then run atlas sync.`
  expect(sync.stderr).toContain(step)
  expect(doctor.stdout).toContain(step)
  expect(sync.stderr).not.toContain('Fix the skill')
  renameSync(copy, join(cwd, 'blocked-copy'))
  success(cwd, 'sync')
  success(cwd, 'sync')
})

test('a valid marker naming another source blocks sync until the copy retires', () => {
  const { cwd, copy } = installedSkill()
  const file = join(copy, marker)
  const written = JSON.parse(readFileSync(file, 'utf8'))

  const foreign =
    JSON.stringify({ ...written, source: './other-source' }) + '\n'

  writeFileSync(file, foreign)

  const conflict = `"${shownPath(copy)}" belongs to a different skill source.`
  const sync = run(cwd, 'sync')
  const doctor = run(cwd, 'doctor')

  expect(sync.code).toBe(1)
  expect(doctor.code).toBe(1)
  expect(sync.stderr).toContain(conflict)
  expect(doctor.stdout).toContain(conflict)
  expect(doctor.stdout).not.toContain('differs from the file Atlas writes')
  expect(sync.stderr).not.toContain('Fix the skill')

  const step = `Move the copy at ${shownPath(copy)} aside, then run atlas sync.`
  expect(sync.stderr).toContain(step)
  expect(doctor.stdout).toContain(step)
  const aside = join(cwd, 'other-copy')
  renameSync(copy, aside)
  success(cwd, 'sync')
  expect(readFileSync(join(aside, marker), 'utf8')).toBe(foreign)

  writeFileSync(file, foreign)
  skillsSupport.selectProjectHosts(cwd, ['claude'])

  expect(success(cwd, 'doctor').stdout).toContain(
    'atlas sync keeps it because its marker names a different skill source.',
  )

  expect(successWithWarnings(cwd, 'sync', '--dry-run').stderr).toContain(
    'because its marker names a different skill source.',
  )

  expect(successWithWarnings(cwd, 'sync').stderr).toContain(
    'because its marker names a different skill source.',
  )

  expect(readFileSync(file, 'utf8')).toBe(foreign)
  expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(instructions)
})

test('the personal marker advice repeats the home for both repair and update', () => {
  const home = skillsSupport.homeFixture()
  const { cwd, source, copy, scope } = installedSkill({ home })
  const file = join(copy, marker)
  unlinkSync(file)
  mkdirSync(file)
  const sync = `atlas sync --scope user --home ${shellArgument(home)}`
  const addAgain = `atlas skill add --scope user --home ${shellArgument(home)} with the same source and skill options`

  expect(successWithWarnings(cwd, 'sync', ...scope).stderr).toContain(
    `Delete the folder at ${shownPath(file)} and run ${sync}, which writes the marker again.`,
  )

  rmSync(file, { recursive: true })
  success(cwd, 'sync', ...scope)
  expect(lstatSync(file).isFile()).toBe(true)

  const next = instructions + '\nVersion two.\n'
  unlinkSync(file)
  mkdirSync(file)
  writeFileSync(join(source, 'SKILL.md'), next)
  const update = run(cwd, ...add, ...scope)

  expect(update.code).toBe(1)

  expect(update.stderr).toContain(
    `Delete the copy at ${shownPath(copy)} and run ${sync} to install it again. Then rerun ${addAgain} to finish the update.`,
  )

  expect(update.stderr).not.toContain('Delete the folder')

  rmSync(file, { recursive: true })

  expect(run(cwd, ...add, ...scope).stderr).toContain(
    'An unmanaged skill exists',
  )

  rmSync(copy, { recursive: true })
  success(cwd, 'sync', ...scope)
  success(cwd, ...add, ...scope)
  success(cwd, 'sync', ...scope)
  expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(next)
})

test('a blocked personal install tells the user to move the copy and rerun skill add', () => {
  const home = skillsSupport.homeFixture()
  const { cwd, source, copy, scope } = installedSkill({ home })
  renameSync(copy, join(cwd, 'original-copy'))
  cpSync(source, copy, { recursive: true })
  mkdirSync(join(copy, marker))
  const blocked = run(cwd, ...add, ...scope)

  expect(blocked.code).toBe(1)

  expect(blocked.stderr).toContain(
    `Move the copy at ${shownPath(copy)} aside, then run atlas skill add --scope user --home ${shellArgument(home)} with the same source and skill options.`,
  )

  renameSync(copy, join(cwd, 'blocked-copy'))
  success(cwd, ...add, ...scope)
  success(cwd, 'sync', ...scope)
})

test('a foreign marker with a different digest does not report local edits', () => {
  const { cwd, copy } = installedSkill()
  const file = join(copy, marker)

  const foreign =
    JSON.stringify({ source: 'path:./other-source', sha256: 'a'.repeat(64) }) +
    '\n'

  writeFileSync(file, foreign)
  skillsSupport.selectProjectHosts(cwd, ['claude'])

  const doctor = success(cwd, 'doctor')
  const reason = 'its marker names a different skill source.'
  expect(doctor.stdout).toContain(reason)
  expect(doctor.stdout).not.toContain('has local edits')

  const removal = successWithWarnings(cwd, 'skill', 'remove', 'review-check')
  expect(removal.stderr).toContain(reason)
  expect(removal.stderr).not.toContain('has local edits')
  expect(readFileSync(file, 'utf8')).toBe(foreign)
  expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(instructions)
})

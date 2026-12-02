import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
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
  localSkill,
  interrupt,
  instructions,
  run,
  success,
} = skillsSupport

const content = 'A file at the recorded copy path.\n'
const install = ['skill', 'add', './review-check', '--host', 'claude']

function installedSkill(scopeType: 'project' | 'user') {
  const cwd = fixture()
  const user = scopeType === 'user'
  const root = user ? homeFixture() : cwd
  const scope = user ? ['--scope', 'user', '--home', root] : []
  const config = user ? join(root, '.atlas') : root
  const source = localSkill(cwd)
  const copy = join(root, '.claude/skills/review-check')
  const savedCopy = join(root, 'copy-aside')
  const installs = join(root, '.atlas/skill-installs.json')
  const manifest = join(config, 'atlas.skills.json')
  const lock = join(config, 'atlas.skills.lock.json')

  mkdirSync(join(root, '.claude'))
  success(cwd, 'init', ...scope)
  success(cwd, ...install, ...scope)

  function stopDuringStaging() {
    const options = {
      scope: scopeType,
      home: user ? root : undefined,
      hosts: ['claude'],
    }

    interrupt(
      cwd,
      `installSkillLines(process.cwd(), "./review-check", ${JSON.stringify(options)}, undefined, { afterStagedFile: () => process.exit(75) })`,
      root,
    )

    const records = join(root, '.atlas/skill-transactions')
    const [record] = readdirSync(records)
    const journal = join(records, record!)
    const data = JSON.parse(readFileSync(journal, 'utf8'))
    const stage = join(root, data.staging)

    return { records, journal, data, stage }
  }

  return {
    cwd,
    root,
    scope,
    source,
    copy,
    savedCopy,
    installs,
    manifest,
    lock,
    stopDuringStaging,
  }
}

function clearSkills(path: string) {
  writeFileSync(path, JSON.stringify({ schema: 1, skills: {} }) + '\n')
}

test('a fresh install ignores a stale record, even when the old pin remains', () => {
  const skill = installedSkill('user')
  const { cwd, scope, copy, savedCopy, installs, manifest, lock } = skill
  const receipt = readFileSync(installs)
  const pin = readFileSync(lock)

  clearSkills(manifest)
  renameSync(copy, savedCopy)

  const { stage, records, data } = skill.stopDuringStaging()

  expect(data.updating).toBe(false)
  expect(readFileSync(installs)).toEqual(receipt)
  expect(readFileSync(lock)).toEqual(pin)
  writeFileSync(copy, content)

  const sync = success(cwd, 'sync', ...scope)

  expect(sync.stdout).toContain('Cleaned recorded skill staging')
  expect(readdirSync(records)).toEqual([])
  expect(existsSync(stage)).toBe(false)
  expect(readFileSync(copy, 'utf8')).toBe(content)
})

test.each(['project', 'user'] as const)(
  'a journal stops recovery without an install record in %s scope',
  (scopeType) => {
    const skill = installedSkill(scopeType)
    const { cwd, root, scope, source, copy, savedCopy, installs } = skill

    writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

    const { journal, data, stage } = skill.stopDuringStaging()
    const stagedFile = join(stage, 'staged/SKILL.md')
    const staged = readFileSync(stagedFile)
    const before = readFileSync(journal)

    expect(data.updating).toBe(true)
    renameSync(installs, join(root, 'installs-aside.json'))
    renameSync(copy, savedCopy)
    writeFileSync(copy, content)

    const rerun =
      scopeType === 'user'
        ? `atlas sync --scope user --home ${shellArgument(root)}`
        : 'atlas sync'

    const message = `A file occupies the recorded skill copy path ${shownPath(copy)} of an interrupted install. Move the file aside and put the original skill folder back if you moved it. Then run ${rerun}.`

    for (const args of [
      ['sync'],
      ['sync', '--dry-run'],
      ['doctor'],
      install,
      ['skill', 'remove', 'review-check'],
    ]) {
      const result = run(cwd, ...args, ...scope)
      const output = args[0] === 'doctor' ? result.stdout : result.stderr

      expect(result.code).toBe(1)
      expect(output).toContain(message)
      expect(output).not.toContain('ENOTDIR')
      expect(readFileSync(journal)).toEqual(before)
      expect(readFileSync(stagedFile)).toEqual(staged)
      expect(readFileSync(copy, 'utf8')).toBe(content)
    }
  },
)

test.each([true, false])(
  'a legacy journal falls back to the install record only with a pin (pinned: %s)',
  (pinned) => {
    const skill = installedSkill('user')

    const {
      cwd,
      root,
      scope,
      source,
      copy,
      savedCopy,
      installs,
      manifest,
      lock,
    } = skill

    writeFileSync(join(source, 'SKILL.md'), instructions + '\nUpdated.\n')

    const { records, journal, data, stage } = skill.stopDuringStaging()

    delete data.updating
    writeFileSync(journal, JSON.stringify(data) + '\n')

    if (!pinned) {
      clearSkills(manifest)
      clearSkills(lock)
    }

    expect(existsSync(installs)).toBe(true)
    renameSync(copy, savedCopy)
    writeFileSync(copy, content)

    const before = readFileSync(journal)
    const stagedFile = join(stage, 'staged/SKILL.md')
    const staged = readFileSync(stagedFile)
    const sync = run(cwd, 'sync', ...scope)

    if (pinned) {
      expect(sync.code).toBe(1)

      expect(sync.stderr).toContain(
        `A file occupies the recorded skill copy path ${shownPath(copy)} of an interrupted install. Move the file aside and put the original skill folder back if you moved it. Then run atlas sync --scope user --home ${shellArgument(root)}.`,
      )

      expect(readFileSync(journal)).toEqual(before)
      expect(readFileSync(stagedFile)).toEqual(staged)
    } else {
      expect(sync.code).toBe(0)
      expect(sync.stdout).toContain('Cleaned recorded skill staging')
      expect(readdirSync(records)).toEqual([])
      expect(existsSync(stage)).toBe(false)
    }

    expect(readFileSync(copy, 'utf8')).toBe(content)
  },
)

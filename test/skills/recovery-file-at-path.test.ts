import { dirname, join } from 'node:path'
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
  homesSupport,
  keptRemovalSupport,
  shellArgument,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport
const { homeFixture, run, personalUpdate, expectRecovered } = skillsSupport
const { personalCopy, expectRestored } = keptRemovalSupport

test('an interrupted install names the file at the recorded skill copy path', () => {
  const home = homeFixture()
  const skills = join(home, '.claude/skills')

  const { cwd, scope } = personalUpdate(home, () => {
    mkdirSync(skills, { recursive: true })
  })

  const destination = join(skills, 'review-check')
  const aside = join(home, 'copy-aside')
  renameSync(destination, aside)
  writeFileSync(destination, 'A file in place of the copy.\n')

  const records = join(home, '.atlas/skill-transactions')
  const [record] = readdirSync(records)
  const path = join(records, record!)
  const before = readFileSync(path)
  const message = `A file occupies the recorded skill copy path ${shownPath(destination)} of an interrupted install. Move the file aside and put the original skill folder back if you moved it. Then run atlas sync --scope user --home ${shellArgument(home)}.`

  expectRecordStops(cwd, scope, 'install', message)
  expect(readFileSync(path)).toEqual(before)

  renameSync(destination, join(home, 'file-aside'))
  renameSync(aside, destination)
  expectRecovered(cwd, scope, home)
})

function expectRecordStops(
  cwd: string,
  scope: string[],
  kind: 'install' | 'removal',
  message: string,
) {
  for (const args of [['sync'], ['sync', '--dry-run'], ['doctor']]) {
    const result = run(cwd, ...args, ...scope)
    expect(result.code).toBe(1)
    const output = args[0] === 'doctor' ? result.stdout : result.stderr

    const expected =
      args[0] === 'doctor'
        ? `Recorded skill ${kind} stops atlas sync. ${message}`
        : message

    expect(output).toContain(expected)
    expect(output).not.toContain('ENOTDIR')
    expect(output).not.toContain('Report this error')
    expect(output).not.toContain('Atlas wrote the guidance')
  }
}

test('an interrupted linked removal names the file above the requested host', () => {
  const { cwd, home, scope, claude, agents } = personalCopy()
  const parent = dirname(claude)
  const aside = join(home, 'claude-aside')
  renameSync(parent, aside)
  writeFileSync(parent, 'A file in place of the requested host parent.\n')

  const message = `Skill destination "${shownPath(join(claude, 'review-check'))}" of an interrupted removal is blocked. A file replaced the folder ${shownPath(parent)} along the requested host path ${shownPath(claude)}. Put that folder back. Then run atlas sync --scope user --home ${shellArgument(home)}.`

  expectRecordStops(cwd, scope, 'removal', message)
  renameSync(parent, join(home, 'file-aside'))
  renameSync(aside, parent)
  expectRestored(cwd, scope, join(agents, 'review-check'))
})

test('an interrupted removal keeps its record when a file hides the recorded host and the link points elsewhere', () => {
  const { cwd, home, scope, agents, claude } = personalCopy()
  const records = join(home, '.atlas/skill-removals')
  const [record] = readdirSync(records)
  const journal = join(records, record!)
  const before = readFileSync(journal)

  const parent = dirname(agents)
  const aside = join(home, 'agents-aside')
  renameSync(parent, aside)
  writeFileSync(parent, 'A file in place of the recorded host parent.\n')
  rmSync(claude)
  const other = join(home, 'other-skills')
  mkdirSync(other)
  symlinkSync(other, claude, 'dir')

  const message = `The recorded host folder ${shownPath(agents)} of an interrupted removal is missing. It may hold the staged skill copy. Put the folder back. Then run atlas sync --scope user --home ${shellArgument(home)}.`

  expectRecordStops(cwd, scope, 'removal', message)
  expect(readFileSync(journal)).toEqual(before)

  renameSync(parent, join(home, 'file-aside'))
  renameSync(aside, parent)
  rmSync(claude)
  symlinkSync(agents, claude, 'dir')
  expectRestored(cwd, scope, join(agents, 'review-check'))
  expect(readdirSync(records)).toEqual([])
})

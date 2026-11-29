import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import {
  folderDeleteCommand,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport
const { fixture, localSkill, run } = skillsSupport

// The identity format of Atlas before it read Windows file IDs: the device,
// the index that stat reports as ino and the birth time.
function oldIdentity(path: string) {
  const info = lstatSync(path)

  return createHash('sha256')
    .update(`${info.dev}:${info.ino}:${info.birthtimeMs}`)
    .digest('hex')
}

// A Windows install record from an earlier version holds an identity of the
// old format, which matches no folder now. Atlas then cannot show that it
// created the copy, so it keeps it and prints the command that deletes it.
// POSIX identities keep their format, so there is no older one to read.
test.skipIf(process.platform !== 'win32')(
  'skill remove keeps a Windows copy whose record holds an identity of the old format',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    expect(run(cwd, 'init').code).toBe(0)

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
    ).toBe(0)

    const copy = join(cwd, '.agents/skills/review-check')
    const path = join(cwd, '.atlas/skill-installs.json')
    const records = JSON.parse(readFileSync(path, 'utf8'))
    const [record] = records.skills['review-check']
    expect(record.identity).not.toBe(oldIdentity(copy))
    record.identity = oldIdentity(copy)
    writeFileSync(path, JSON.stringify(records))

    const removed = run(cwd, 'skill', 'remove', 'review-check')
    expect(removed.code).toBe(0)
    expect(removed.stdout).not.toContain('Kept skill copy')

    expect(removed.stderr).toContain(
      `Kept skill copy at ${shownPath(copy)} because it is not the folder this machine recorded.`,
    )

    expect(removed.stderr).toContain(
      `To delete it, run:\n  ${folderDeleteCommand(copy)}`,
    )

    expect(existsSync(join(copy, 'SKILL.md'))).toBe(true)
  },
)

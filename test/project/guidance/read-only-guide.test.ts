import { chmodSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { guidanceSupport, homesSupport } from '../../support/index.ts'

const { fixture, runner } = guidanceSupport
const { test } = homesSupport

// POSIX replaces a read-only file in a writable folder, and the new file
// takes its mode. Windows refuses to replace or delete a file with the
// read-only attribute, so Atlas clears it around the rename (#85).
test('add replaces a read-only root guide and keeps it read-only', () => {
  const cwd = fixture()
  const run = runner(cwd)
  expect(run('init').code).toBe(0)
  const agents = join(cwd, 'AGENTS.md')
  const before = readFileSync(agents)
  chmodSync(agents, 0o444)

  const added = run('add', 'react')

  expect(added.stderr).toBe('')
  expect(added.code).toBe(0)
  expect(readFileSync(agents).equals(before)).toBe(false)
  expect(statSync(agents).mode & 0o222).toBe(0)

  expect(
    readdirSync(cwd).filter((entry) => entry.startsWith('.atlas-')),
  ).toEqual([])
})

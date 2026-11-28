import { dirname, join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { deleteCommand } from '../../src/git/index.ts'
import { homesSupport } from '../support/index.ts'

const { test, directory } = homesSupport

const git = Bun.which('git')

function folder(root: string, name: string) {
  const path = join(root, name)
  mkdirSync(path, { recursive: true })
  writeFileSync(join(path, 'SKILL.md'), 'Skill.\n')

  return path
}

test('deleteCommand gives rm, or Remove-Item on Windows, for a folder git does not track', () => {
  const root = directory('atlas-delete-')
  const path = folder(root, 'my skill')
  const options = { root, search: { path: '' } }

  expect(deleteCommand(path, { ...options, platform: 'linux' })).toBe(
    `rm -r '${path}'`,
  )

  expect(deleteCommand(path, { ...options, platform: 'win32' })).toBe(
    `Remove-Item -Recurse '${path.replaceAll('\\', '/')}'`,
  )

  const quoted = folder(root, "it's")

  expect(deleteCommand(quoted, { ...options, platform: 'win32' })).toBe(
    `Remove-Item -Recurse '${quoted.replaceAll('\\', '/').replace("'", "''")}'`,
  )
})

test.skipIf(!git)('deleteCommand gives git rm for a folder git tracks', () => {
  const root = directory('atlas-delete-')
  const path = folder(root, 'skills/review-check')
  const search = { path: dirname(git!) }

  const run = (...args: string[]) =>
    expect(Bun.spawnSync([git!, ...args], { cwd: root }).exitCode).toBe(0)

  run('init', '--quiet')
  run('add', 'skills/review-check/SKILL.md')

  expect(
    deleteCommand(path, { root, cwd: root, platform: 'linux', search }),
  ).toBe(`git rm -r ${path}`)

  const elsewhere = directory('atlas-delete-cwd-')

  expect(
    deleteCommand(path, { root, cwd: elsewhere, platform: 'linux', search }),
  ).toBe(`git -C ${root} rm -r ${path}`)

  // An untracked folder in the same work tree takes rm.
  const untracked = folder(root, 'skills/other')

  expect(
    deleteCommand(untracked, { root, cwd: root, platform: 'linux', search }),
  ).toBe(`rm -r ${untracked}`)
})

import { dirname, join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { type DeleteCommand } from '../../../src/git/index.ts'
import { homesSupport } from '../../support/index.ts'

const { directory } = homesSupport

export const git = Bun.which('git')

export function folder(root: string, name: string) {
  const path = join(root, name)
  mkdirSync(path, { recursive: true })
  writeFileSync(join(path, 'SKILL.md'), 'Skill.\n')

  return path
}

export const shown = (path: string) => path.replaceAll('\\', '/')

export function repository(name = '') {
  const root = join(directory('atlas-delete-'), name)
  mkdirSync(root, { recursive: true })
  const search = { path: dirname(git!) }

  const run = (...args: string[]) =>
    expect(Bun.spawnSync([git!, ...args], { cwd: root }).exitCode).toBe(0)

  run('init', '--quiet')

  const commit = () =>
    run(
      '-c',
      'user.name=Atlas Test',
      '-c',
      'user.email=atlas@example.invalid',
      'commit',
      '--quiet',
      '--no-gpg-sign',
      '-m',
      'Add files',
    )

  return { root, search, run, commit }
}

// The one command Atlas prints for a folder or a link.
export function single(result: DeleteCommand): string {
  if (result.kind !== 'folder' && result.kind !== 'link')
    throw new Error(`Expected one command, got ${JSON.stringify(result)}`)

  return result.command
}

// Runs a printed POSIX command in cwd, as a user pastes it into a shell.
export function paste(printed: DeleteCommand | string, cwd: string) {
  const command = typeof printed === 'string' ? printed : single(printed)
  const result = Bun.spawnSync(['/bin/sh', '-c', command], { cwd })
  expect(result.stderr.toString()).toBe('')
  expect(result.exitCode).toBe(0)
}

import { dirname, join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { childEnvironment } from '../../support/child-environment.ts'
import { homesSupport } from '../../support/index.ts'

const { directory } = homesSupport

export const git = Bun.which('git')

export function folder(root: string, name: string) {
  const path = join(root, name)
  mkdirSync(path, { recursive: true })
  writeFileSync(join(path, 'SKILL.md'), 'Skill.\n')

  return path
}

export function repository(name = '') {
  const root = join(directory('atlas-delete-'), name)
  mkdirSync(root, { recursive: true })
  const search = { path: dirname(git!) }

  const run = (...args: string[]) =>
    expect(
      Bun.spawnSync([git!, ...args], { env: childEnvironment({}), cwd: root })
        .exitCode,
    ).toBe(0)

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

export {
  single,
  paste,
  pastePowerShell,
  powerShellTimeout,
} from '../../support/index.ts'

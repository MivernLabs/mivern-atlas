import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { childEnvironment } from './child-environment.ts'
import { cli, fixture } from './personal-profile.ts'

export function checkoutCommands(
  home = fixture(),
  overrides: NodeJS.ProcessEnv = {},
) {
  const env = childEnvironment({
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: home,
    CODEX_HOME: '',
    COPILOT_HOME: '',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(home, 'gitconfig'),
    NO_COLOR: '1',
    CI: '1',
    ...overrides,
  })

  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, env, stdio: 'pipe', encoding: 'utf8' })

  const run = (cwd: string, ...args: string[]) => {
    const result = Bun.spawnSync(
      [process.execPath, cli, ...args, '--no-input'],
      { cwd, env },
    )

    return {
      code: result.exitCode,
      output: result.stdout.toString() + result.stderr.toString(),
    }
  }

  const success = (cwd: string, ...args: string[]) => {
    const result = run(cwd, ...args)
    expect(result).toMatchObject({ ...result, code: 0 })

    return result.output
  }

  const commit = (root: string) => {
    git(root, 'init', '--quiet')
    git(root, 'config', 'core.autocrlf', 'true')
    git(root, 'add', '--all')

    git(
      root,
      '-c',
      'user.name=Atlas Test',
      '-c',
      'user.email=atlas@example.invalid',
      'commit',
      '--quiet',
      '-m',
      'Add fixture',
    )
  }

  const clone = (from: string, to: string) =>
    git(
      from,
      'clone',
      '--quiet',
      '--no-local',
      '--config',
      'core.autocrlf=true',
      '--',
      from,
      to,
    )

  return { run, success, git, commit, clone }
}

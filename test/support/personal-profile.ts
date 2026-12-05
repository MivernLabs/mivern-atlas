import { join, dirname } from 'node:path'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { directory, homeDirectory } from './homes.ts'
import { commandStderr } from './command-stderr.ts'
import { githubFixtureEnvironment } from './child-environment.ts'

export const cli = join(import.meta.dir, '../../src/main.ts')

export const localSkill =
  '---\nname: local-review\ndescription: Local fixture.\n---\n\nLocal skill body.\n'

export function fixture() {
  return directory('atlas-personal-test-')
}

export function homeFixture() {
  return homeDirectory('atlas-personal-test-home-')
}

export function put(path: string, value: string) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, value)
}

export function json(path: string) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

export function runner(cwd: string, home: string, preload?: string) {
  return (args: string[], denyNetwork = false) => {
    const result = Bun.spawnSync(
      [
        process.execPath,
        ...(preload ? ['--preload', preload] : []),
        cli,
        ...args,
        '--scope',
        'user',
        '--home',
        home,
      ],
      {
        cwd,
        env: githubFixtureEnvironment(home, {
          PATH: '',
          CODEX_HOME: '',
          COPILOT_HOME: '',
          ATLAS_DENY_NETWORK: denyNetwork ? '1' : '0',
        }),
      },
    )

    return {
      code: result.exitCode,
      stdout: result.stdout.toString(),
      stderr: commandStderr(result.stderr.toString(), args),
    }
  }
}

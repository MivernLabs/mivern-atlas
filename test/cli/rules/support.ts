import { expect } from 'bun:test'
import { type GuidanceRules } from '../../../src/project/index.ts'
import {
  childEnvironment,
  githubFixtureEnvironment,
} from '../../support/child-environment.ts'
import { cli } from '../../support/scopes.ts'

export function rules(cwd: string, args: string[], preload?: string) {
  const overrides = {
    FORCE_COLOR: undefined,
    NO_COLOR: '',
    CODEX_HOME: '',
    COPILOT_HOME: '',
  }

  const env = preload
    ? githubFixtureEnvironment(cwd, overrides)
    : childEnvironment(overrides)

  const result = Bun.spawnSync(
    [
      process.execPath,
      ...(preload ? ['--preload', preload] : []),
      cli,
      'rules',
      ...args,
    ],
    { cwd, env },
  )

  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  }
}

export function view(cwd: string, ...args: string[]): GuidanceRules {
  const result = rules(cwd, [...args, '--json'])

  expect(result.code).toBe(0)
  expect(result.stderr).toBe('')

  return JSON.parse(result.stdout) as GuidanceRules
}

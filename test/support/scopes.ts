import {
  rmSync,
  realpathSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
} from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { commandStderr } from './command-stderr.ts'
import { childEnvironment } from './child-environment.ts'

export const cli = join(import.meta.dir, '../../src/main.ts')

const fixtures: string[] = []

export function fixture() {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'atlas-scopes-')))
  fixtures.push(cwd)
  mkdirSync(join(cwd, '.atlas'))
  writeFileSync(join(cwd, 'CLAUDE.md'), '@AGENTS.md\n')

  return cwd
}

export function put(cwd: string, file: string, contents: string | Buffer) {
  const path = join(cwd, file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, contents)
}

export function read(cwd: string, file: string) {
  return readFileSync(join(cwd, file), 'utf8')
}

export function run(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync([process.execPath, cli, ...args], {
    cwd,
    env: childEnvironment({ PATH: '', CODEX_HOME: '', COPILOT_HOME: '' }),
  })

  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: commandStderr(result.stderr.toString(), args),
  }
}

export function success(cwd: string, ...args: string[]) {
  const result = run(cwd, ...args)

  if (result.code !== 0) throw new Error(result.stderr || result.stdout)

  return result.stdout
}

export function removeFixtures(): void {
  for (const cwd of fixtures.splice(0))
    rmSync(cwd, { recursive: true, force: true })
}

import { rmSync, realpathSync, mkdtempSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { commandStderr } from './command-stderr.ts'

export const cli = fileURLToPath(new URL('../../src/main.ts', import.meta.url))

const projects: string[] = []

export function fixture() {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'atlas-project-')))
  projects.push(cwd)

  return cwd
}

export function run(cwd: string, ...args: string[]) {
  const result = Bun.spawnSync([process.execPath, cli, ...args], { cwd })

  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: commandStderr(result.stderr.toString(), args),
  }
}

export function removeFixtures(): void {
  for (const cwd of projects.splice(0))
    rmSync(cwd, { recursive: true, force: true })
}

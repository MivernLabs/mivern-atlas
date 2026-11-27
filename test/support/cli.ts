import { fileURLToPath } from 'node:url'
import { realpathSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

export const cli = fileURLToPath(new URL('../../src/main.ts', import.meta.url))

export const projects: string[] = []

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
    stderr: result.stderr.toString(),
  }
}

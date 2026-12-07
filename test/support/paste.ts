import { tmpdir } from 'node:os'
import { expect } from 'bun:test'
import { type DeleteCommand } from '../../src/git/index.ts'
import { childEnvironment } from './child-environment.ts'

// The one command Atlas prints for a folder or a link.
export function single(result: DeleteCommand): string {
  if (result.kind !== 'folder' && result.kind !== 'link')
    throw new Error(`Expected one command, got ${JSON.stringify(result)}`)

  return result.command
}

// Runs a printed POSIX command in cwd, as a user pastes it into a shell.
export function paste(printed: DeleteCommand | string, cwd: string) {
  const command = typeof printed === 'string' ? printed : single(printed)

  const result = Bun.spawnSync(['/bin/sh', '-c', command], {
    env: childEnvironment({}),
    cwd,
  })

  expect(result.stderr.toString()).toBe('')
  expect(result.exitCode).toBe(0)
}

// Windows PowerShell takes one to two seconds to start on a CI runner, so a
// test that pastes commands into it needs more than the default 5 seconds.
export const powerShellTimeout = 30_000

// Runs a printed Windows command at cwd, as a user pastes it into Windows
// PowerShell 5.1, the PowerShell that every Windows ships. The user went to
// cwd with Set-Location, which leaves the PowerShell process running in the
// folder it started in, so PowerShell starts in the temp folder. An encoded
// command reaches PowerShell without another layer of quoting. Progress
// output would reach stderr. PowerShell exits with 1 when the last command
// fails.
export function pastePowerShell(printed: DeleteCommand | string, cwd: string) {
  const command = typeof printed === 'string' ? printed : single(printed)
  const location = `'${cwd.replaceAll("'", "''")}'`

  const encoded = Buffer.from(
    `$ProgressPreference = 'SilentlyContinue'; Set-Location -LiteralPath ${location}; ${command}`,
    'utf16le',
  ).toString('base64')

  const result = Bun.spawnSync(
    [
      'powershell.exe',
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      encoded,
    ],
    { env: childEnvironment({}), cwd: tmpdir() },
  )

  expect(result.stderr.toString()).toBe('')
  expect(result.exitCode).toBe(0)
}

// Runs a printed command in the platform's shell, as a user pastes it.
export function pasteCommand(command: string, cwd: string) {
  if (process.platform === 'win32') pastePowerShell(command, cwd)
  else paste(command, cwd)
}

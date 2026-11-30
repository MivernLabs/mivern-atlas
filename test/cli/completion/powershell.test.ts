import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { childEnvironment, cliSupport } from '../../support/index.ts'

const { cli, fixture, removeFixtures } = cliSupport
const executable = Bun.which('pwsh')

afterEach(removeFixtures)

test.skipIf(!executable)(
  'inserts literal PowerShell candidates in both completion modes',
  () => {
    if (!executable) throw new Error('Missing pwsh.')

    const cwd = fixture()
    const setup = join(cwd, 'completion.ps1')
    const literal = 'apps/rock’` roll'

    writeFileSync(
      join(cwd, 'atlas.json'),
      JSON.stringify({
        schema: 2,
        packs: {},
        scopes: {
          'apps/mobile client': { packs: {} },
          [literal]: { packs: {} },
        },
      }),
    )

    const env = childEnvironment({
      HOME: cwd,
      USERPROFILE: cwd,
      ATLAS_BUN: process.execPath,
      ATLAS_CLI: cli,
      ATLAS_SETUP: setup,
    })

    const script = Bun.spawnSync(
      [process.execPath, cli, 'completion', 'powershell'],
      { cwd, env },
    )

    expect(script.exitCode).toBe(0)
    expect(script.stdout.toString()).not.toContain('Invoke-Expression')
    writeFileSync(setup, script.stdout)

    const result = Bun.spawnSync(
      [
        executable,
        '-NoLogo',
        '-NoProfile',
        '-Command',
        String.raw`
    function atlas { & $env:ATLAS_BUN $env:ATLAS_CLI @args }
    . $env:ATLAS_SETUP
    foreach ($mode in @('MenuComplete', 'Complete')) {
        Set-PSReadLineKeyHandler -Key Tab -Function $mode
        foreach ($inputLine in @('atlas rules --path apps\mob', 'atlas scope remove apps/roc', 'atlas rules --path ')) {
            $result = [System.Management.Automation.CommandCompletion]::CompleteInput($inputLine, $inputLine.Length, $null)
            $result.CompletionMatches | ForEach-Object { $_.CompletionText }
        }
    }
  `,
      ],
      { cwd, env },
    )

    expect(result.exitCode).toBe(0)
    expect(result.stderr.toString()).toBe('')
    const values = ["'apps/mobile client'", "'apps/rock’’` roll'"]

    expect(result.stdout.toString().trimEnd().split(/\r?\n/)).toEqual([
      ...values,
      ...values,
      ...values,
      ...values,
    ])
  },
)

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const windows = process.platform === 'win32'

function run(args, extraEnv) {
  const result = spawnSync(args[0], args.slice(1), {
    encoding: 'utf8',
    stderr: 'inherit',
    env: { ...process.env, ...extraEnv },
    timeout: 120_000,
  })

  if (result.error) throw result.error

  if (result.status !== 0) {
    process.stderr.write(result.stdout)

    throw new Error(`${args[0]} failed (${result.signal ?? result.status}).`)
  }

  return result.stdout.trim()
}

function runCmd(args) {
  if (!windows) return run(args)

  // PowerShell invokes npm.cmd and the installed shims with the argument list.
  const command = `
    $arguments = ConvertFrom-Json -InputObject $env:ATLAS_CHECK_COMMAND
    $executable = $arguments[0]
    $parameters = @($arguments | Select-Object -Skip 1)
    & $executable @parameters
    exit $LASTEXITCODE
  `

  const encoded = Buffer.from(command, 'utf16le').toString('base64')

  return run(
    [
      'powershell.exe',
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      encoded,
    ],
    { ATLAS_CHECK_COMMAND: JSON.stringify(args) },
  )
}

function checkInstalled(packages, target, version) {
  const temporary = mkdtempSync(join(tmpdir(), 'atlas-npm-install-'))
  const prefix = join(temporary, 'prefix')
  const home = join(temporary, 'home')
  const npm = windows ? 'npm.cmd' : 'npm'

  try {
    mkdirSync(home)

    const tarballs = [`atlas-${target}`, 'atlas'].map((name) =>
      join(
        temporary,
        runCmd([
          npm,
          'pack',
          '--pack-destination',
          temporary,
          resolve(packages, name),
        ]),
      ),
    )

    const installed = runCmd([
      npm,
      'install',
      '-g',
      '--prefix',
      prefix,
      '--offline',
      '--no-audit',
      '--no-fund',
      ...tarballs,
    ])

    process.stdout.write(installed + '\n')

    for (const name of ['atlas', 'mivern-atlas']) {
      const executable = windows ? `${name}.cmd` : join('bin', name)

      const actual = runCmd([
        join(prefix, executable),
        '--version',
        '--home',
        home,
      ])

      assert.equal(actual, version)
      process.stdout.write(`${name} --version: ${actual}\n`)
    }
  } finally {
    rmSync(temporary, { recursive: true, force: true })
  }
}

const [, , packages, target, version] = process.argv
checkInstalled(packages, target, version)

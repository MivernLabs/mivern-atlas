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
    windowsVerbatimArguments: extraEnv !== undefined,
    timeout: 120_000,
  })

  if (result.error) throw result.error
  if (result.status !== 0)
    throw new Error(`${args[0]} failed (${result.signal ?? result.status}).`)

  return result.stdout.trim()
}

function runCmd(args) {
  if (!windows) return run(args)

  // Expand arguments from the environment so cmd does not expand percent signs in paths.
  const variables = Object.fromEntries(
    args.map((arg, index) => [`ATLAS_ARG_${index}`, arg]),
  )

  const command = args.map((_, index) => `"%ATLAS_ARG_${index}%"`).join(' ')

  return run(['cmd.exe', '/d', '/v:off', '/c', `"${command}"`], variables)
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

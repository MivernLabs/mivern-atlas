import { strict as assert } from 'node:assert'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { version } from '../../package.json'
import { compile } from './compile'
import { generatePackages } from './packages'
import { binaryName, npmOs, targetName, targets } from './targets'

const hostLibc =
  process.platform === 'linux'
    ? run([
        'node',
        '-p',
        'process.report.getReport().header.glibcVersionRuntime ? "glibc" : "musl"',
      ])
    : undefined

const host = targets.find(
  (target) =>
    npmOs(target) === process.platform &&
    target.cpu === process.arch &&
    ('libc' in target ? target.libc : undefined) === hostLibc,
)

if (!host)
  throw new Error(`No release target for ${process.platform}-${process.arch}.`)

const output = 'dist/npm'

if (existsSync(output)) {
  throw new Error(
    `Move the existing ${output} directory before running release:check.`,
  )
}

mkdirSync('.tmp', { recursive: true })
const temporary = mkdtempSync(resolve('.tmp', 'atlas-release-check-'))
const home = join(temporary, 'home')
const prefix = join(temporary, 'prefix')

try {
  mkdirSync(home)

  const binary = join(temporary, binaryName(host))
  compile(binary, targetName(host))
  const directories = generatePackages(temporary, [host])

  const tarballs = directories.map((directory) =>
    join(
      temporary,
      runNpm(['pack', '--pack-destination', temporary, resolve(directory)]),
    ),
  )

  const installOutput = runNpm([
    'install',
    '-g',
    '--prefix',
    prefix,
    '--offline',
    '--no-audit',
    '--no-fund',
    ...tarballs,
  ])

  console.log(installOutput)

  for (const name of ['atlas', 'mivern-atlas']) {
    const executable =
      process.platform === 'win32' ? `${name}.cmd` : join('bin', name)

    const args = [resolve(prefix, executable), '--version', '--home', home]
    const actual = process.platform === 'win32' ? runCmd(args) : run(args)
    assert.equal(actual, version)
    console.log(`${name} --version: ${actual}`)
  }

  const smoke = run([
    'node',
    join(import.meta.dir, 'smoke.mjs'),
    binary,
    version,
  ])

  console.log(smoke)
} finally {
  rmSync(temporary, { recursive: true, force: true })
  rmSync(output, { recursive: true, force: true })
}

function runNpm(args: string[]): string {
  return process.platform === 'win32'
    ? runCmd(['npm.cmd', ...args])
    : run(['npm', ...args])
}

function runCmd(args: string[]): string {
  // Expand arguments from the environment so cmd does not expand percent signs in paths.
  const variables = Object.fromEntries(
    args.map((arg, index) => [`ATLAS_ARG_${index}`, arg]),
  )

  const command = args.map((_, index) => `"%ATLAS_ARG_${index}%"`).join(' ')

  return run(['cmd.exe', '/d', '/v:off', '/c', `"${command}"`], variables)
}

function run(args: string[], extraEnv?: Record<string, string>): string {
  const result = Bun.spawnSync(args, {
    stderr: 'inherit',
    env: { ...process.env, ...extraEnv },
    windowsVerbatimArguments: extraEnv !== undefined,
  })

  if (!result.success) {
    throw new Error(
      `${args[0]} failed (${result.signalCode ?? result.exitCode}).`,
    )
  }

  return result.stdout.toString().trim()
}

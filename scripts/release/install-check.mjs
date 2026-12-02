import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { withPlatformRegistry } from './install-registry.mjs'
import { smokeSkill } from './smoke-skill.mjs'

const windows = process.platform === 'win32'
const exec = promisify(execFile)

function invocation([file, ...args], options) {
  const { env, cwd } = options

  const spawnOptions = {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    timeout: 120_000,
  }

  if (!windows) return [file, args, spawnOptions]

  // PowerShell invokes npm.cmd and the installed shims with the argument list.
  const command = `
    $arguments = ConvertFrom-Json -InputObject $env:ATLAS_CHECK_COMMAND
    $executable = $arguments[0]
    $parameters = @($arguments | Select-Object -Skip 1)
    & $executable @parameters
    exit $LASTEXITCODE
  `

  const encoded = Buffer.from(command, 'utf16le').toString('base64')
  spawnOptions.env.ATLAS_CHECK_COMMAND = JSON.stringify([file, ...args])

  return [
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    spawnOptions,
  ]
}

function run(args, options) {
  const result = spawnSync(...invocation(args, options))

  if (result.error) throw result.error

  if (result.status !== 0) {
    process.stderr.write(result.stdout)
    process.stderr.write(result.stderr)

    throw new Error(`${args[0]} failed (${result.signal ?? result.status}).`)
  }

  return result.stdout.trim()
}

async function checkInstalled(packages, target, version) {
  const temporary = mkdtempSync(join(tmpdir(), 'atlas-npm-install-'))
  const prefix = join(temporary, 'prefix')
  const npmrc = join(temporary, '.npmrc')
  const npm = windows ? 'npm.cmd' : 'npm'

  const env = {
    npm_config_cache: join(temporary, 'cache'),
    npm_config_userconfig: npmrc,
  }

  const platform = resolve(packages, `atlas-${target}`)

  try {
    const [tarball, launcher] = [platform, resolve(packages, 'atlas')].map(
      (directory) =>
        join(
          temporary,
          run([npm, 'pack', '--pack-destination', temporary, directory], {
            env,
          }),
        ),
    )

    const manifest = JSON.parse(
      readFileSync(join(platform, 'package.json'), 'utf8'),
    )

    // Serve the optional package over loopback so this works without external network access.
    await withPlatformRegistry(
      { name: manifest.name, version, tarball, manifest },
      async (registry) => {
        writeFileSync(npmrc, `@mivernlabs:registry=${registry}\n`)

        const args = [
          npm,
          'install',
          '-g',
          '--prefix',
          prefix,
          '--no-audit',
          '--no-fund',
          '--include=optional',
          '--noproxy=127.0.0.1,localhost',
          launcher,
        ]

        const { stdout } = await exec(
          ...invocation(args, { cwd: temporary, env }),
        )

        process.stdout.write(stdout)
      },
    )

    const globalPackages = run([npm, 'root', '-g', '--prefix', prefix], {
      cwd: temporary,
      env,
    })

    const launcherPackages = join(
      globalPackages,
      '@mivernlabs/atlas/node_modules',
    )

    const platformInstalled = [launcherPackages, globalPackages].find(
      (directory) => existsSync(join(directory, manifest.name, 'package.json')),
    )

    if (!platformInstalled)
      throw new Error(
        `npm did not install the optional platform package ${manifest.name}@${version} from the local registry.`,
      )

    const notices = 'THIRD-PARTY-NOTICES.txt'
    const sourceNotices = readFileSync(join(platform, notices))

    for (const directory of [
      join(platformInstalled, manifest.name),
      join(globalPackages, '@mivernlabs/atlas'),
    ]) {
      assert.deepEqual(readFileSync(join(directory, notices)), sourceNotices)
    }

    for (const name of ['atlas', 'mivern-atlas']) {
      const executable = windows ? `${name}.cmd` : join('bin', name)
      const project = join(temporary, name)
      const home = join(project, 'home')

      mkdirSync(home, { recursive: true })

      function atlas(args) {
        return run([join(prefix, executable), ...args], {
          cwd: project,
          env: { HOME: home, USERPROFILE: home },
        })
      }

      assert.equal(atlas(['--version', '--home', home]), version)
      atlas(['init'])
      smokeSkill(project, atlas)
      assert.doesNotMatch(atlas(['doctor']), /no atomic no-replace rename/)

      process.stdout.write(
        `${name} ${version} npm install smoke test passed.\n`,
      )
    }
  } finally {
    try {
      rmSync(temporary, {
        recursive: true,
        force: true,
        ...(windows ? { maxRetries: 5, retryDelay: 100 } : {}),
      })
    } catch (error) {
      if (!windows) throw error

      process.stderr.write(
        `Could not remove temporary npm install folder ${temporary} (${error.message}).\n`,
      )
    }
  }
}

const [, , packages, target, version] = process.argv
await checkInstalled(packages, target, version)

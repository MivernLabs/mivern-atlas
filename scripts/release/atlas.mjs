#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { constants } from 'node:os'
import { linuxLibc } from './libc.mjs'

const require = createRequire(import.meta.url)
const { optionalDependencies } = require('./package.json')
const packagePrefix = '@mivernlabs/atlas-'

const supported = Object.keys(optionalDependencies).map((name) =>
  name.slice(packagePrefix.length),
)

function findBinary(target, extension) {
  try {
    return require.resolve(
      `${packagePrefix}${target}/atlas-${target}${extension}`,
    )
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error

    return undefined
  }
}

function launch() {
  const { platform, arch } = process
  const os = platform === 'win32' ? 'windows' : platform
  const base = `${os}-${arch}`

  if (!supported.includes(base)) {
    process.stderr.write(
      `Atlas has no build for ${base}. Supported targets: ${supported.join(', ')}.\n`,
    )

    process.exitCode = 1

    return
  }

  const extension = platform === 'win32' ? '.exe' : ''
  const musl = platform === 'linux' && linuxLibc() === 'musl'
  const target = musl ? `${base}-musl` : base
  const expected = `${packagePrefix}${target}`
  const alternate = musl ? base : `${base}-musl`

  const path =
    findBinary(target, extension) ??
    (platform === 'linux' ? findBinary(alternate, extension) : undefined)

  if (!path) {
    process.stderr.write(
      `Atlas could not find ${expected}. npm silently skips optional dependencies when it cannot access the registry. Set @mivernlabs:registry=https://npm.pkg.github.com in .npmrc, authenticate with a token that has read:packages access, and reinstall with optional dependencies enabled.\n`,
    )

    process.exitCode = 1

    return
  }

  const child = spawn(path, process.argv.slice(2), { stdio: 'inherit' })
  const signals = platform === 'win32' ? [] : ['SIGTERM', 'SIGHUP']

  // A terminal sends Ctrl+C to the child and launcher in the same process group.
  const ignoreInterrupt = () => {}
  process.on('SIGINT', ignoreInterrupt)

  function forward(signal) {
    if (child.pid) child.kill(signal)
  }

  for (const signal of signals) process.on(signal, forward)

  function stopForwarding() {
    process.removeListener('SIGINT', ignoreInterrupt)
    for (const signal of signals) process.removeListener(signal, forward)
  }

  child.once('error', (error) => {
    stopForwarding()

    process.stderr.write(`Atlas could not start ${path}. ${error.message}\n`)

    process.exitCode = 1
  })

  child.once('exit', (code, signal) => {
    stopForwarding()

    if (signal) {
      process.exitCode = 128 + constants.signals[signal]

      if (platform !== 'win32') process.kill(process.pid, signal)

      return
    }

    process.exitCode = code ?? 1
  })
}

launch()

#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { constants } from 'node:os'

const resolvePackage = createRequire(import.meta.url).resolve

function launch() {
  const { platform, arch, report } = process
  const os = platform === 'win32' ? 'windows' : platform

  const musl =
    platform === 'linux' && !report.getReport().header.glibcVersionRuntime

  const target = `${os}-${arch}${musl ? '-musl' : ''}`
  const expected = `@mivernlabs/atlas-${target}`
  const binary = `atlas-${target}${platform === 'win32' ? '.exe' : ''}`
  let path

  try {
    path = resolvePackage(`${expected}/${binary}`)
  } catch {
    process.stderr.write(
      `Atlas could not find ${expected} for ${target}. Install Atlas with optional dependencies enabled on a supported platform.\n`,
    )

    process.exitCode = 1

    return
  }

  const child = spawn(path, process.argv.slice(2), { stdio: 'inherit' })

  const signals =
    platform === 'win32'
      ? ['SIGINT', 'SIGBREAK']
      : ['SIGINT', 'SIGTERM', 'SIGHUP']

  function forward(signal) {
    if (child.pid) child.kill(signal)
  }

  for (const signal of signals) process.on(signal, forward)

  function stopForwarding() {
    for (const signal of signals) process.removeListener(signal, forward)
  }

  child.once('error', (error) => {
    stopForwarding()

    process.stderr.write(
      `Atlas could not start ${expected}. ${error.message}\n`,
    )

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

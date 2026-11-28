import * as fs from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { mock } from 'bun:test'

// Takes the write lock at lock in a separate process, so a test can stop
// it at one step, kill it there or let another process take the lock in
// between. signals is the folder where the processes leave marker files.
const [mode, lock, signals] = process.argv.slice(2) as [string, string, string]
const mark = (name: string) => fs.writeFileSync(join(signals, name), '')

const wait = (name: string) => {
  const deadline = Date.now() + 10_000

  while (!fs.existsSync(join(signals, name))) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${name}`)

    Bun.sleepSync(5)
  }
}

const state = dirname(lock)
const kill = () => process.kill(process.pid, 'SIGKILL')

// A folder the lock takes shape in or moves to before it reaches its path.
const lockFolder = (path: string) =>
  path === lock ||
  (dirname(path) === state && basename(path).startsWith('.atlas-write-lock-'))

const { readFileSync, renameSync, mkdirSync, rmSync, writeFileSync } = fs
let paused = false

mock.module('node:fs', () => ({
  ...fs,
  // pause-after-read stops right after it first reads the lock's owner.
  readFileSync(path: string, ...rest: unknown[]) {
    const result = (readFileSync as (...args: unknown[]) => unknown)(
      path,
      ...rest,
    )

    if (
      mode === 'pause-after-read' &&
      !paused &&
      path === join(lock, 'owner.json')
    ) {
      paused = true
      mark('read')
      wait('resume')
    }

    return result
  },
  renameSync(from: string, to: string) {
    renameSync(from, to)

    if (mode === 'pause-after-read' && from === lock) {
      mark('moved')
      wait('taken')
    }

    if (mode === 'kill-after-takeover-move' && from === lock) kill()
  },
  mkdirSync(path: string, ...rest: unknown[]) {
    const result = (mkdirSync as (...args: unknown[]) => unknown)(path, ...rest)

    if (mode === 'kill-after-mkdir' && lockFolder(path)) kill()

    return result
  },
  rmSync(path: string, ...rest: unknown[]) {
    ;(rmSync as (...args: unknown[]) => unknown)(path, ...rest)

    if (
      mode === 'kill-in-release' &&
      basename(path) === 'owner.json' &&
      lockFolder(dirname(path))
    )
      kill()
  },
  writeFileSync(path: string, ...rest: unknown[]) {
    ;(writeFileSync as (...args: unknown[]) => unknown)(path, ...rest)

    if (mode === 'kill-after-claim' && basename(path).startsWith('claim-'))
      kill()
  },
}))

const { takeLock } = await import('../../../src/files/write-lock.ts')

try {
  const held = takeLock(lock, () => new Error('held'))
  process.stdout.write('acquired\n')

  if (mode === 'hold') {
    mark('holding')
    wait('exit')
  }

  held.release()
} catch (error) {
  process.stdout.write(`${String(error)}\n`)
}

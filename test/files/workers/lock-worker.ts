import * as fs from 'node:fs'
import { hostname } from 'node:os'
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

const {
  readFileSync,
  readdirSync,
  renameSync,
  mkdirSync,
  rmSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
  linkSync,
  lstatSync,
} = fs

const claimPath = (path: string) =>
  dirname(path) === lock && basename(path).startsWith('claim-')

// no-links and no-renames run on a file system without hard links, and
// no-renames also without an atomic no-replace rename.
const linkless = mode === 'no-renames' || mode === 'claim-folder-removed'

// busy-probe also runs without a native no-replace rename, so the rename
// checks the lock path first.
if (mode === 'no-renames' || mode === 'busy-probe' || mode === 'busy-source')
  mock.module('../../../src/files/native-rename.ts', () => ({
    bindNativeRenames: () => undefined,
  }))

const nativeBusy = mode === 'WIN32_5' || mode === 'WIN32_32'

if (nativeBusy)
  mock.module('../../../src/files/native-rename.ts', () => ({
    bindNativeRenames: () => ({
      noReplace: () => ({ error: 'Native folder is busy.', code: mode }),
    }),
  }))

// The busy modes run as on Windows, which reports EPERM for an entry that
// another command is deleting, and busy() takes EPERM as busy on any
// platform. busy-target in signals names the entry. busy-leftover,
// busy-lock and busy-probe fail its lstat. busy-old-owner fails its read
// with EPERM and denied-old-owner with EACCES, without the busy mapping.
const busyMode = [
  'busy-leftover',
  'busy-lock',
  'busy-probe',
  'busy-source',
  'busy-old-owner',
  'busy-leftover-delete',
].includes(mode)

const failedStat = ['busy-leftover', 'busy-lock', 'busy-probe'].includes(mode)

// denied-claim fails the read with EACCES too. busy-source fails every
// rename of a built folder to the lock path with EPERM, as antivirus
// software that holds a new folder makes Windows do.
// uncoded-old-owner fails it with an error that has no code.
const failedRead =
  mode === 'busy-old-owner'
    ? 'EPERM'
    : mode === 'denied-old-owner' || mode === 'denied-claim'
      ? 'EACCES'
      : mode === 'uncoded-old-owner'
        ? ''
        : undefined

const failedDelete =
  mode === 'denied-leftover-delete' || mode === 'busy-leftover-delete'

const vanishingEntry = mode === 'vanished-leftover-entry'

const busyTarget =
  (busyMode && mode !== 'busy-source') ||
  failedRead !== undefined ||
  failedDelete ||
  vanishingEntry
    ? fs.readFileSync(join(signals, 'busy-target'), 'utf8')
    : undefined

const refused = (code: string, call: string, path: string) =>
  Object.assign(
    new Error(`${code}: operation not permitted, ${call} '${path}'`),
    {
      code,
    },
  )

if (busyMode || nativeBusy) {
  const retry = await import('../../../src/files/rename-retry.ts')

  const isBusy = retry.busy

  mock.module('../../../src/files/rename-retry.ts', () => ({
    ...retry,
    busy: (error: unknown) => isBusy(error, 'win32'),
  }))
}

// A rival command's claim, which no-renames publishes when its own link to
// the claim path fails for want of hard links. The worker leaves a copy in
// signals, so the test can compare the claim byte for byte.
const rival = JSON.stringify({
  pid: process.ppid,
  host: 'rival',
  started: new Date().toISOString(),
})

let paused = false
let owners = 0

// built-folder-removed runs as on Windows while another command's cleanup
// deletes the first folder this command builds. Windows marks the folder
// for deletion, so creating the owner file fails with EPERM while the folder
// still shows. The deletion completes right before this command's rmdir.
let deleting: string | undefined
let deleted = false
let entryVanished = false

mock.module('node:fs', () => ({
  ...fs,
  // pause-after-read stops right after it first reads the lock's owner.
  readFileSync(path: string, ...rest: unknown[]) {
    if (failedRead !== undefined && path === busyTarget)
      throw failedRead === ''
        ? new Error(`Cannot read ${path}`)
        : refused(failedRead, 'open', path)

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
    if (mode === 'busy-source' && to === lock)
      throw refused('EPERM', 'rename', from)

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
    if (
      mode === 'built-folder-removed' &&
      !deleted &&
      basename(path) === 'owner.json' &&
      dirname(path) !== lock &&
      lockFolder(dirname(path))
    ) {
      deleted = true
      deleting = dirname(path)

      throw refused('EPERM', 'open', path)
    }

    // built-folder-kept fails the owner file of the first folder with EIO
    // after something else put a file in it, so the folder stays.
    if (
      mode === 'built-folder-kept' &&
      basename(path) === 'owner.json' &&
      dirname(path) !== lock &&
      lockFolder(dirname(path))
    ) {
      writeFileSync(join(dirname(path), 'other'), '')

      throw refused('EIO', 'open', path)
    }

    // A kill right after the claim file is created and before it is
    // written. The command writes its lock's owner file first and its
    // claim next, as a claim file or as the owner file of a folder.
    if (
      mode === 'kill-creating-claim' &&
      (basename(path).startsWith('claim-') ||
        (basename(path) === 'owner.json' && ++owners === 2))
    ) {
      fs.closeSync(fs.openSync(path, 'wx'))
      kill()
    }

    ;(writeFileSync as (...args: unknown[]) => unknown)(path, ...rest)
  },
  rmdirSync(path: string, ...rest: unknown[]) {
    if (path === deleting) {
      deleting = undefined
      rmdirSync(path)
    }

    return (rmdirSync as (...args: unknown[]) => unknown)(path, ...rest)
  },
  unlinkSync(path: string) {
    if (failedDelete && path === busyTarget)
      throw refused('EPERM', 'unlink', path)

    unlinkSync(path)
  },
  lstatSync(path: string, ...rest: unknown[]) {
    if (failedStat && path === busyTarget) throw refused('EPERM', 'lstat', path)

    if (vanishingEntry && !entryVanished && path === busyTarget) {
      unlinkSync(path)
      entryVanished = true
    }

    return (lstatSync as (...args: unknown[]) => unknown)(path, ...rest)
  },
  readdirSync(path: string, ...rest: unknown[]) {
    // Another command's cleanup removes a claim folder as soon as the claim
    // left it empty.
    if (
      mode === 'claim-folder-removed' &&
      lockFolder(path) &&
      path !== lock &&
      readdirSync(path).length === 0
    )
      rmdirSync(path)

    return (readdirSync as (...args: unknown[]) => unknown)(path, ...rest)
  },
  // A claim reaches its path through a link.
  linkSync(from: string, to: string) {
    if (mode === 'no-renames' && claimPath(to)) {
      writeFileSync(to, rival, { flag: 'wx' })
      writeFileSync(join(signals, 'rival.json'), rival)
    }

    if (linkless)
      throw Object.assign(new Error('ENOTSUP: hard links'), {
        code: 'ENOTSUP',
      })

    // macOS reports EINVAL from link when another command removes the lock
    // folder at that moment.
    if (mode === 'einval-claim' && claimPath(to)) {
      rmSync(lock, { recursive: true })

      throw Object.assign(new Error('EINVAL: invalid argument, link'), {
        code: 'EINVAL',
      })
    }

    if (mode === 'einval-replaced-lock' && claimPath(to)) {
      renameSync(lock, join(state, 'previous-lock'))
      mkdirSync(lock)

      writeFileSync(
        join(lock, 'owner.json'),
        JSON.stringify({
          pid: process.pid,
          host: hostname(),
          started: new Date().toISOString(),
        }),
      )

      throw refused('EINVAL', 'link', to)
    }

    linkSync(from, to)

    if (mode === 'kill-after-claim' && basename(to).startsWith('claim-')) kill()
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

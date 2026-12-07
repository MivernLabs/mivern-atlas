import { join } from 'node:path'
import { hostname } from 'node:os'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect } from 'bun:test'
import { childEnvironment } from '../support/child-environment.ts'
import {
  diagnosticRow,
  expectKilled,
  folderDeleteCommand,
  homesSupport,
  skillsSupport,
} from '../support/index.ts'
import {
  machineIdentity,
  portablePath,
  takeLock,
} from '../../src/files/index.ts'

const { test, directory } = homesSupport
const { fixture, run } = skillsSupport

const worker = fileURLToPath(
  new URL('./workers/lock-worker.ts', import.meta.url),
)

const stress = fileURLToPath(
  new URL('./workers/lock-stress.ts', import.meta.url),
)

// The pid of a process that has exited.
function exitedPid() {
  const child = Bun.spawnSync([process.execPath, '-e', ''], {
    env: childEnvironment({}),
  })

  expect(child.exitCode).toBe(0)

  return child.pid
}

// A lock that a process of this machine took before it stopped.
function staleLock(lock: string) {
  mkdirSync(lock)

  writeFileSync(
    join(lock, 'owner.json'),
    JSON.stringify({
      pid: exitedPid(),
      host: hostname(),
      started: new Date().toISOString(),
    }),
  )
}

test('a write lock with an invalid UTF-8 owner stays in place', () => {
  const lock = join(directory('atlas-lock-'), '.write-lock')
  staleLock(lock)
  const file = join(lock, 'owner.json')
  const owner = JSON.parse(readFileSync(file, 'utf8'))
  const bytes = Buffer.from(JSON.stringify({ ...owner, started: 'ab!cd' }))
  bytes[bytes.indexOf('!')] = 0xff
  writeFileSync(file, bytes)

  const held = new Error('Lock held.')

  expect(() => takeLock(lock, () => held)).toThrow(held)

  expect(readFileSync(file)).toEqual(bytes)
})

test('a write lock with a directory at owner.json stays held', () => {
  const lock = join(directory('atlas-lock-'), '.write-lock')
  const file = join(lock, 'owner.json')
  mkdirSync(file, { recursive: true })
  const held = new Error('Lock held.')

  expect(() => takeLock(lock, () => held)).toThrow(held)
  expect(readdirSync(lock)).toEqual(['owner.json'])
  expect(readdirSync(file)).toEqual([])
})

test.skipIf(process.platform === 'win32')(
  'a write lock with a link at owner.json stays held',
  () => {
    const root = directory('atlas-lock-')
    const lock = join(root, '.write-lock')
    const target = join(root, 'owner-target.json')
    writeFileSync(target, '{}')
    mkdirSync(lock)
    symlinkSync(target, join(lock, 'owner.json'))
    const held = new Error('Lock held.')

    expect(() => takeLock(lock, () => held)).toThrow(held)
    expect(readdirSync(lock)).toEqual(['owner.json'])
    expect(readFileSync(target, 'utf8')).toBe('{}')
  },
)

const leftInUse =
  /^Warning: Atlas left the lock folder .+, because (?:Windows reports it in use\. The next Atlas command deletes it|deleting it failed with (?:EPERM|EACCES|EBUSY)\. Windows reports the folder is in use or access was denied\. If this warning repeats, confirm that no Atlas command is running, then delete it)\.$/

function start(mode: string, lock: string, signals: string) {
  return Bun.spawn([process.execPath, worker, mode, lock, signals], {
    env: childEnvironment({}),
    stdout: 'pipe',
    stderr: 'pipe',
  })
}

async function signal(signals: string, ...names: string[]) {
  for (let index = 0; index < 2000; index++) {
    const found = names.find((name) => existsSync(join(signals, name)))

    if (found) return found

    await Bun.sleep(5)
  }

  throw new Error(`Timed out waiting for ${names.join(' or ')}`)
}

async function output(child: ReturnType<typeof start>) {
  await child.exited

  return (await new Response(child.stdout).text()).trim()
}

// B reads the stale lock and stops. A then takes it over and holds a new
// lock. When B goes on, it must treat the new lock as held. If B moved it
// aside, D would find the path free and take the lock while A holds it.
test('a command that read a stale lock leaves the lock another command took over', async () => {
  const folder = directory('atlas-lock-')
  const signals = join(folder, 'signals')
  mkdirSync(signals)
  const lock = join(folder, '.write-lock')
  staleLock(lock)

  const b = start('pause-after-read', lock, signals)
  await signal(signals, 'read')
  const a = start('hold', lock, signals)

  try {
    await signal(signals, 'holding')
    writeFileSync(join(signals, 'resume'), '')

    await Promise.race([signal(signals, 'moved'), b.exited])

    const d = start('once', lock, signals)
    expect(await output(d)).toBe('Error: held')
    writeFileSync(join(signals, 'taken'), '')
    expect(await output(b)).toBe('Error: held')

    const owner = JSON.parse(readFileSync(join(lock, 'owner.json'), 'utf8'))
    expect(owner.pid).toBe(a.pid)
  } finally {
    writeFileSync(join(signals, 'exit'), '')
    writeFileSync(join(signals, 'taken'), '')
    expect(await output(a)).toBe('acquired')
  }

  expect(readdirSync(folder)).toEqual(['signals'])
})

// A kill at any step of taking, taking over or releasing the lock leaves no
// lock without an owner, so a plain rerun runs and removes what is left.
test.each([
  ['after it created a lock folder', 'kill-after-mkdir', false],
  ['while it released the lock', 'kill-in-release', false],
  ['after it claimed a stale lock', 'kill-after-claim', true],
  ['after it moved a stale lock aside', 'kill-after-takeover-move', true],
])('a rerun runs after a kill %s', async (_, mode, stale) => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  const lock = join(cwd, '.atlas/.write-lock')
  const signals = directory('atlas-lock-signals-')

  if (stale) staleLock(lock)

  const child = start(mode, lock, signals)
  await child.exited
  // On Windows a kill exits with 1 like an error, which would print one.
  expect(await new Response(child.stderr).text()).toBe('')
  expectKilled(child)

  const sync = run(cwd, 'sync')
  expect(sync.stderr).toBe('')
  expect(sync.code).toBe(0)
  expect(existsSync(lock)).toBe(false)

  expect(
    readdirSync(join(cwd, '.atlas')).filter((name) =>
      name.startsWith('.atlas-write-'),
    ),
  ).toEqual([])
})

// A lock folder that another command removes while this one links its claim
// counts as free, also when macOS reports EINVAL for it. A claim folder that
// another command's cleanup removes once the claim left it does not undo the
// claim.
test.each([
  ['the lock folder vanishes while it links its claim', 'einval-claim'],
  ['its claim folder is removed by another command', 'claim-folder-removed'],
])('a command takes a stale lock when %s', async (_, mode) => {
  const folder = directory('atlas-lock-')
  const signals = join(folder, 'signals')
  mkdirSync(signals)
  const lock = join(folder, '.write-lock')
  staleLock(lock)

  expect(await output(start(mode, lock, signals))).toBe('acquired')
  expect(readdirSync(folder)).toEqual(['signals'])
})

// Windows marks a folder for deletion before it removes the name, so a
// command can fail to create its owner file in a folder that another
// command's cleanup is deleting, still see the folder, and find it gone when
// it removes it. The command builds another folder and takes the lock.
test('a command takes the lock when another command deletes its new lock folder', async () => {
  const folder = directory('atlas-lock-')
  const signals = join(folder, 'signals')
  mkdirSync(signals)
  const lock = join(folder, '.write-lock')

  const child = start('built-folder-removed', lock, signals)
  expect(await output(child)).toBe('acquired')
  expect(await new Response(child.stderr).text()).toBe('')
  expect(readdirSync(folder)).toEqual(['signals'])
})

// Only a folder that another command removed counts as gone. Any other
// failure to remove the new folder stops the command.
test('a command reports a new lock folder it cannot remove', async () => {
  const folder = directory('atlas-lock-')
  const signals = join(folder, 'signals')
  mkdirSync(signals)
  const lock = join(folder, '.write-lock')

  const child = start('built-folder-kept', lock, signals)
  expect(await output(child)).toMatch(/^Error: (ENOTEMPTY|EEXIST)/)

  const left = readdirSync(folder).filter((name) => name !== 'signals')
  expect(left).toHaveLength(1)
  expect(readdirSync(join(folder, left[0]!))).toEqual(['other'])
})

test('a command leaves a replacement lock held after claim linking fails', async () => {
  const folder = directory('atlas-lock-')
  const signals = join(folder, 'signals')
  mkdirSync(signals)
  const lock = join(folder, '.write-lock')
  staleLock(lock)
  const original = readFileSync(join(lock, 'owner.json'))
  const child = start('einval-replaced-lock', lock, signals)

  expect(await output(child)).toBe('Error: held')
  expect(readdirSync(lock)).toEqual(['owner.json'])

  expect(JSON.parse(readFileSync(join(lock, 'owner.json'), 'utf8')).pid).toBe(
    child.pid,
  )

  expect(readFileSync(join(folder, 'previous-lock', 'owner.json'))).toEqual(
    original,
  )
})

// Without hard links and without an atomic no-replace rename, a claim could
// replace a rival's claim. The command keeps the lock held instead, and the
// held message gives the manual step.
test('a command without hard links or no-replace renames leaves a stale lock held', async () => {
  const folder = directory('atlas-lock-')
  const signals = join(folder, 'signals')
  mkdirSync(signals)
  const lock = join(folder, '.write-lock')
  staleLock(lock)
  const owner = readFileSync(join(lock, 'owner.json'))

  expect(await output(start('no-renames', lock, signals))).toBe('Error: held')
  expect(readFileSync(join(lock, 'owner.json'))).toEqual(owner)

  expect(readdirSync(lock).sort()).toEqual(['claim-1.json', 'owner.json'])

  expect(readFileSync(join(lock, 'claim-1.json'))).toEqual(
    readFileSync(join(signals, 'rival.json')),
  )

  expect(readdirSync(folder).sort()).toEqual(['.write-lock', 'signals'])
})

// Windows reports EPERM for an entry that another command is deleting. A
// leftover lock folder with such an entry stays for this run, and the
// command takes the lock. The next command removes the folder.
test('a busy entry in a leftover lock folder leaves the folder for the next command', async () => {
  const folder = directory('atlas-lock-')
  const signals = join(folder, 'signals')
  mkdirSync(signals)
  const lock = join(folder, '.write-lock')

  const leftover = join(
    folder,
    '.atlas-write-lock-00000000-0000-4000-8000-000000000000',
  )

  staleLock(leftover)
  writeFileSync(join(signals, 'busy-target'), join(leftover, 'owner.json'))

  const busy = start('busy-leftover', lock, signals)
  expect(await output(busy)).toBe('acquired')
  expect(await new Response(busy.stderr).text()).toBe('')
  expect(existsSync(leftover)).toBe(true)

  expect(await output(start('once', lock, signals))).toBe('acquired')
  expect(readdirSync(folder).sort()).toEqual(['signals'])
})

// A busy entry of the lock itself during a takeover means that the lock is
// held. The command says so, and a rerun takes the stale lock over.
test('a busy entry of a stale lock reports the lock held', async () => {
  const folder = directory('atlas-lock-')
  const signals = join(folder, 'signals')
  mkdirSync(signals)
  const lock = join(folder, '.write-lock')
  staleLock(lock)
  writeFileSync(join(signals, 'busy-target'), join(lock, 'owner.json'))

  const busy = start('busy-lock', lock, signals)
  expect(await output(busy)).toBe('Error: held')
  expect(await new Response(busy.stderr).text()).toBe('')
  expect(existsSync(join(lock, 'owner.json'))).toBe(true)

  expect(await output(start('once', lock, signals))).toBe('acquired')
  expect(readdirSync(folder).sort()).toEqual(['signals'])
})

// An owner file older than a minute counts as abandoned only when Atlas can
// read that it has no owner. A read that Windows reports busy leaves the
// folder for the next command.
test('a leftover lock folder whose old owner file reads busy stays', async () => {
  const folder = directory('atlas-lock-')
  const signals = join(folder, 'signals')
  mkdirSync(signals)
  const lock = join(folder, '.write-lock')

  const leftover = join(
    folder,
    '.atlas-write-lock-00000000-0000-4000-8000-000000000000',
  )

  mkdirSync(leftover)
  const owner = join(leftover, 'owner.json')
  writeFileSync(owner, '')
  const old = new Date(Date.now() - 120_000)
  utimesSync(owner, old, old)
  writeFileSync(join(signals, 'busy-target'), owner)

  const busy = start('busy-old-owner', lock, signals)
  expect(await output(busy)).toBe('acquired')
  expect(existsSync(owner)).toBe(true)

  expect(await output(start('once', lock, signals))).toBe('acquired')
  expect(readdirSync(folder).sort()).toEqual(['signals'])
})

// A permission error on an old owner file leaves the folder too. Atlas
// cannot read whether a running command holds it, so it never deletes it,
// and the command goes on.
test('a leftover lock folder whose old owner file cannot be read stays', async () => {
  const folder = directory('atlas-lock-')
  const signals = join(folder, 'signals')
  mkdirSync(signals)
  const lock = join(folder, '.write-lock')

  const leftover = join(
    folder,
    '.atlas-write-lock-00000000-0000-4000-8000-000000000000',
  )

  mkdirSync(leftover)
  const owner = join(leftover, 'owner.json')
  writeFileSync(owner, '')
  const old = new Date(Date.now() - 120_000)
  utimesSync(owner, old, old)
  writeFileSync(join(signals, 'busy-target'), owner)

  expect(await output(start('denied-old-owner', lock, signals))).toBe(
    'acquired',
  )

  expect(existsSync(owner)).toBe(true)
  expect(existsSync(lock)).toBe(false)
})

// A read error without a code is no proof that the file has no owner. Here
// the owner file names this running test process, so deleting it as
// abandoned would remove a live owner.
test('a leftover lock folder whose owner file fails to read without a code stays', async () => {
  const folder = directory('atlas-lock-')
  const signals = join(folder, 'signals')
  mkdirSync(signals)
  const lock = join(folder, '.write-lock')

  const leftover = join(
    folder,
    '.atlas-write-lock-00000000-0000-4000-8000-000000000000',
  )

  mkdirSync(leftover)
  const owner = join(leftover, 'owner.json')

  writeFileSync(
    owner,
    JSON.stringify({
      pid: process.pid,
      host: hostname(),
      machine: machineIdentity() ?? null,
      started: new Date().toISOString(),
    }),
  )

  const old = new Date(Date.now() - 120_000)
  utimesSync(owner, old, old)
  writeFileSync(join(signals, 'busy-target'), owner)

  expect(await output(start('uncoded-old-owner', lock, signals))).toBe(
    'acquired',
  )

  expect(existsSync(owner)).toBe(true)
})

test('sync keeps a leftover lock with an invalid UTF-8 owner and doctor names it', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)

  const name = '.atlas/.atlas-write-lock-00000000-0000-4000-8000-000000000000'
  const leftover = join(cwd, name)
  mkdirSync(leftover)
  const owner = join(leftover, 'owner.json')
  const bytes = Buffer.from([0xff])
  writeFileSync(owner, bytes)
  const old = new Date(Date.now() - 120_000)
  utimesSync(owner, old, old)

  expect(run(cwd, 'sync').code).toBe(0)
  expect(readFileSync(owner)).toEqual(bytes)

  expect(run(cwd, 'doctor').stdout).toMatch(
    diagnosticRow(
      'warn',
      name,
      `Atlas cannot read or remove this leftover lock folder, so it leaves it. Confirm that no Atlas command is running, then delete it.\nTo delete it, run:\n  ${folderDeleteCommand(leftover)}`,
    ),
  )
})

test.each(['denied-leftover-delete', 'busy-leftover-delete'])(
  'cleanup advises what to do when unlink fails after inspection in %s',
  async (mode) => {
    const folder = directory('atlas-lock-')
    const signals = join(folder, 'signals')
    mkdirSync(signals)
    const lock = join(folder, '.write-lock')

    const leftover = join(
      folder,
      '.atlas-write-lock-00000000-0000-4000-8000-000000000000',
    )

    staleLock(leftover)
    const owner = join(leftover, 'owner.json')
    writeFileSync(join(signals, 'busy-target'), owner)

    const child = start(mode, lock, signals)
    expect(await output(child)).toBe('acquired')
    expect(existsSync(owner)).toBe(true)

    const advice =
      process.platform === 'win32' || mode === 'busy-leftover-delete'
        ? 'Windows reports the folder is in use or access was denied. If this warning repeats, confirm that no Atlas command is running, then delete it.'
        : 'Confirm that no Atlas command is running, then delete it.'

    expect((await new Response(child.stderr).text()).trimEnd()).toBe(
      `Warning: Atlas left the lock folder ${portablePath(leftover)}, because deleting it failed with EPERM. ${advice}`,
    )
  },
)

test('cleanup removes the leftover folder even if an entry vanishes before lstat', async () => {
  const folder = directory('atlas-lock-')
  const signals = join(folder, 'signals')
  mkdirSync(signals)
  const lock = join(folder, '.write-lock')

  const leftover = join(
    folder,
    '.atlas-write-lock-00000000-0000-4000-8000-000000000000',
  )

  staleLock(leftover)
  writeFileSync(join(signals, 'busy-target'), join(leftover, 'owner.json'))

  const child = start('vanished-leftover-entry', lock, signals)
  expect(await output(child)).toBe('acquired')
  expect(await new Response(child.stderr).text()).toBe('')
  expect(existsSync(leftover)).toBe(false)
})

// On POSIX, an owner file that nobody may read stays with its folder, sync
// succeeds, and doctor names the folder with the command that deletes it.
test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'sync leaves a leftover lock folder with an unreadable owner file and doctor names it',
  () => {
    const cwd = fixture()
    expect(run(cwd, 'init').code).toBe(0)

    const leftover = join(
      cwd,
      '.atlas/.atlas-write-lock-00000000-0000-4000-8000-000000000000',
    )

    mkdirSync(leftover)
    const owner = join(leftover, 'owner.json')
    writeFileSync(owner, '')
    const old = new Date(Date.now() - 120_000)
    utimesSync(owner, old, old)
    chmodSync(owner, 0o000)

    try {
      const sync = run(cwd, 'sync')
      expect(sync.stderr).toBe('')
      expect(sync.code).toBe(0)
      expect(run(cwd, 'sync').code).toBe(0)
      expect(existsSync(owner)).toBe(true)

      expect(run(cwd, 'doctor').stdout).toMatch(
        diagnosticRow(
          'warn',
          `.atlas/.atlas-write-lock-00000000-0000-4000-8000-000000000000`,
          `Atlas cannot read or remove this leftover lock folder, so it leaves it. Confirm that no Atlas command is running, then delete it.\nTo delete it, run:\n  ${folderDeleteCommand(leftover)}`,
        ),
      )
    } finally {
      chmodSync(owner, 0o600)
    }
  },
)

// A claim that Atlas cannot read cannot show that the lock is stale, so the
// lock stays held.
test('a stale lock with an unreadable claim stays held', async () => {
  const folder = directory('atlas-lock-')
  const signals = join(folder, 'signals')
  mkdirSync(signals)
  const lock = join(folder, '.write-lock')
  staleLock(lock)
  const claim = join(lock, 'claim-1.json')
  writeFileSync(claim, readFileSync(join(lock, 'owner.json')))
  writeFileSync(join(signals, 'busy-target'), claim)

  expect(await output(start('denied-claim', lock, signals))).toBe('Error: held')
  expect(existsSync(claim)).toBe(true)
})

// A folder this command built that Windows keeps busy, with no lock at the
// path, is not a held lock. The command names the busy folder instead.
test('a built lock folder that stays busy stops the command with its name', async () => {
  const folder = directory('atlas-lock-')
  const signals = join(folder, 'signals')
  mkdirSync(signals)
  const lock = join(folder, '.write-lock')
  const result = await output(start('busy-source', lock, signals))

  expect(result).toMatch(
    /^Error: Windows reports the folder .+\.atlas-write-lock-[0-9a-f-]+ busy, so Atlas cannot take the write lock\./,
  )

  expect(existsSync(lock)).toBe(false)
})

// Without a native no-replace rename, the rename checks the lock path first.
// A busy entry there means that the lock is held.
test('a busy lock path during the rename check reports the lock held', async () => {
  const folder = directory('atlas-lock-')
  const signals = join(folder, 'signals')
  mkdirSync(signals)
  const lock = join(folder, '.write-lock')
  writeFileSync(join(signals, 'busy-target'), lock)

  expect(await output(start('busy-probe', lock, signals))).toBe('Error: held')
  expect(await output(start('once', lock, signals))).toBe('acquired')
  expect(readdirSync(folder).sort()).toEqual(['signals'])
})

test.each(['WIN32_5', 'WIN32_32'])(
  'a native %s rename refusal on an occupied path reports the lock held',
  async (code) => {
    const folder = directory('atlas-lock-')
    const signals = join(folder, 'signals')
    const lock = join(folder, '.write-lock')
    mkdirSync(signals)
    mkdirSync(lock)

    expect(await output(start(code, lock, signals))).toBe('Error: held')
    expect(readdirSync(folder).sort()).toEqual(['.write-lock', 'signals'])
  },
)

const lockLeftovers = (cwd: string) =>
  readdirSync(join(cwd, '.atlas')).filter((name) =>
    name.startsWith('.atlas-write-'),
  )

// A claim file appears at its path only with its content, so a kill while a
// command publishes its claim never leaves an empty claim that blocks a
// rerun. A temporary file the kill left stays until it is a minute old,
// because a running command may still be writing it.
test('a rerun runs right after a kill while a command published its claim', async () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  const lock = join(cwd, '.atlas/.write-lock')
  const signals = directory('atlas-lock-signals-')
  staleLock(lock)

  const child = start('kill-creating-claim', lock, signals)
  await child.exited
  // On Windows a kill exits with 1 like an error, which would print one.
  expect(await new Response(child.stderr).text()).toBe('')
  expectKilled(child)

  const sync = run(cwd, 'sync')
  expect(sync.stderr).toBe('')
  expect(sync.code).toBe(0)
  expect(existsSync(lock)).toBe(false)

  // The killed command's claim folder holds its unwritten owner file.
  expect(lockLeftovers(cwd)).toHaveLength(1)
  const old = new Date(Date.now() - 120_000)

  for (const name of lockLeftovers(cwd))
    for (const file of readdirSync(join(cwd, '.atlas', name)))
      utimesSync(join(cwd, '.atlas', name, file), old, old)

  expect(run(cwd, 'sync').code).toBe(0)
  expect(lockLeftovers(cwd)).toEqual([])
})

// Commands that contend for the lock, also while some of them die holding
// it, each either take it or report it held. None fails with a file error
// from a lock that moved between two reads, and none holds it while another
// running command does.
test.each([
  ['', '0'],
  [' while holders die', '1'],
])(
  'contending commands%s take the lock or report it held',
  async (_, crash) => {
    const folder = directory('atlas-lock-stress-')
    mkdirSync(join(folder, '.atlas'))

    const workers = Array.from({ length: 6 }, () =>
      Bun.spawn([process.execPath, stress, folder, '100', crash], {
        env: childEnvironment({}),
        stdout: 'pipe',
        stderr: 'pipe',
      }),
    )

    await Promise.all(workers.map((child) => child.exited))

    // On Windows a command may find a moved-aside lock folder in use and
    // leave it with a warning, which the next command's cleanup handles.
    for (const child of workers) {
      const lines = (await new Response(child.stderr).text())
        .split('\n')
        .filter((line) => line !== '' && !leftInUse.test(line))

      expect(lines).toEqual([])
    }

    const results = readFileSync(join(folder, 'results'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, number>)

    expect(results).toHaveLength(6)

    // A file error, such as ENOENT or EINVAL from a lock folder that moved
    // away, shows up as another outcome.
    for (const counts of results)
      for (const key of Object.keys(counts)) {
        expect(key).not.toMatch(/ENOENT|EINVAL/)
        expect(['acquired', 'held']).toContain(key)
      }

    expect(results.some((counts) => (counts.acquired ?? 0) > 0)).toBe(true)

    // A lock that a dead holder left is taken over once all of them stopped.
    takeLock(
      join(folder, '.atlas/.write-lock'),
      () => new Error('held'),
    ).release()

    expect(readdirSync(join(folder, '.atlas'))).toEqual([])
  },
  60_000,
)

function machineLock(lock: string, owner: object) {
  mkdirSync(lock)

  writeFileSync(
    join(lock, 'owner.json'),
    JSON.stringify({
      pid: exitedPid(),
      started: new Date().toISOString(),
      ...owner,
    }),
  )
}

// macOS changes the host name with the network, such as Mac.lan and
// Mac.local, so a lock names this machine by an identity that stays.
test.skipIf(machineIdentity() === undefined)(
  'a stale lock of this machine under an older host name is taken over',
  () => {
    const cwd = fixture()
    expect(run(cwd, 'init').code).toBe(0)
    const lock = join(cwd, '.atlas/.write-lock')

    machineLock(lock, {
      host: `${hostname()}-on-another-network`,
      machine: machineIdentity(),
    })

    const sync = run(cwd, 'sync')
    expect(sync.stderr).toBe('')
    expect(sync.code).toBe(0)
    expect(existsSync(lock)).toBe(false)
  },
)

// A copied project carries its lock to a machine that may share the host
// name. The identity tells them apart.
test('a lock of another machine with this host name still blocks', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  const lock = join(cwd, '.atlas/.write-lock')
  machineLock(lock, { host: hostname(), machine: 'another-machine' })

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain('Atlas has a write lock.')
  expect(existsSync(lock)).toBe(true)
})

// Each lock records the identity of the machine next to its host name.
test('a lock records this machine', () => {
  const folder = directory('atlas-lock-')
  const lock = join(folder, '.write-lock')
  const held = takeLock(lock, () => new Error('held'))

  try {
    const owner = JSON.parse(readFileSync(join(lock, 'owner.json'), 'utf8'))

    expect(owner).toMatchObject({
      pid: process.pid,
      host: hostname(),
      machine: machineIdentity() ?? null,
    })
  } finally {
    held.release()
  }
})

// Two Macs can share a LocalHostName, so a Mac whose IOPlatformUUID Atlas
// cannot read records no identity, and its stale locks block.
test.skipIf(process.platform !== 'darwin')(
  'a Mac without a readable IOPlatformUUID records no machine identity',
  () => {
    const machine = fileURLToPath(
      new URL('./workers/machine-worker.ts', import.meta.url),
    )

    // The test runner applies the mock to a built-in module, which a plain
    // run does not.
    const child = Bun.spawnSync([process.execPath, 'test', machine], {
      env: childEnvironment({}),
    })

    const lines = child.stdout.toString().trim().split('\n')
    expect(lines).toContain('undefined')
    expect(lines.some((line) => /^[0-9a-f]{64}$/.test(line))).toBe(false)
  },
)

// Takeover reads every claim, so a claim file that holds anything but a
// stopped owner of this machine keeps the lock held and stays as it is.
test('a stale lock with an unreadable older claim stays held and keeps the claim', () => {
  const folder = directory('atlas-lock-')
  const lock = join(folder, '.write-lock')
  staleLock(lock)
  writeFileSync(join(lock, 'claim-1.json'), 'My notes')

  writeFileSync(
    join(lock, 'claim-2.json'),
    JSON.stringify({
      pid: exitedPid(),
      host: hostname(),
      started: new Date().toISOString(),
    }),
  )

  expect(() => takeLock(lock, () => new Error('held'))).toThrow('held')
  expect(readFileSync(join(lock, 'claim-1.json'), 'utf8')).toBe('My notes')
})

// Leftover cleanup removes only the folders Atlas names with a UUID.
test('leftover cleanup keeps a folder that only shares the lock prefix', () => {
  const folder = directory('atlas-lock-')
  const notes = join(folder, '.atlas-write-lock-owner-notes')
  mkdirSync(notes)
  const file = join(notes, 'owner.json')
  writeFileSync(file, '{"message":"My notes"}')
  const old = new Date(Date.now() - 120_000)
  utimesSync(file, old, old)

  takeLock(join(folder, '.write-lock'), () => new Error('held')).release()

  expect(readFileSync(file, 'utf8')).toBe('{"message":"My notes"}')
})

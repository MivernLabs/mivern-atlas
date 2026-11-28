import { join } from 'node:path'
import { hostname } from 'node:os'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect } from 'bun:test'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test, directory } = homesSupport
const { fixture, run } = skillsSupport

const worker = fileURLToPath(
  new URL('./workers/lock-worker.ts', import.meta.url),
)

// The pid of a process that has exited.
function exitedPid() {
  const child = Bun.spawnSync([process.execPath, '-e', ''])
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

function start(mode: string, lock: string, signals: string) {
  return Bun.spawn([process.execPath, worker, mode, lock, signals], {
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
  expect(child.signalCode).toBe('SIGKILL')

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

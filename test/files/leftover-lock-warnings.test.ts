import {
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect } from 'bun:test'
import { portablePath } from '../../src/files/index.ts'
import {
  childEnvironment,
  homesSupport,
  skillsSupport,
} from '../support/index.ts'

const { test, directory } = homesSupport
const { fixture, run } = skillsSupport

const worker = fileURLToPath(
  new URL('./workers/leftover-lock-worker.ts', import.meta.url),
)

const deleteAdvice =
  process.platform === 'win32'
    ? 'Windows reports the folder is in use or access was denied. If this warning repeats, confirm that no Atlas command is running, then delete it.'
    : 'Confirm that no Atlas command is running, then delete it.'

function exitedPid() {
  const child = Bun.spawnSync([process.execPath, '-e', ''], {
    env: childEnvironment({}),
  })

  expect(child.exitCode).toBe(0)

  return child.pid
}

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

function start(mode: string, lock: string, signals: string, home: string) {
  return Bun.spawn([process.execPath, worker, mode, lock, signals], {
    stdout: 'pipe',
    stderr: 'pipe',
    env: childEnvironment({ HOME: home, USERPROFILE: home }),
  })
}

async function output(child: ReturnType<typeof start>) {
  await child.exited

  return (await new Response(child.stdout).text()).trim()
}

function warningFor(folder: string) {
  return `Warning: Atlas left the lock folder ${portablePath(folder)}, because deleting it failed with EPERM. ${deleteAdvice}`
}

test('sync warns once per undeletable leftover and cleans leftovers before both locks', async () => {
  const cwd = fixture()
  const home = directory('atlas-lock-home-')
  const signals = directory('atlas-lock-signals-')
  expect(run(cwd, 'init').code).toBe(0)

  const state = join(cwd, '.atlas')
  const lock = join(state, '.write-lock')

  const kept = join(
    state,
    '.atlas-write-lock-00000000-0000-4000-8000-000000000001',
  )

  const cleanedFirst = join(
    state,
    '.atlas-write-lock-00000000-0000-4000-8000-000000000002',
  )

  const cleanedSecond = join(
    state,
    '.atlas-write-lock-00000000-0000-4000-8000-000000000003',
  )

  const lateKept = join(
    state,
    '.atlas-write-lock-00000000-0000-4000-8000-000000000004',
  )

  staleLock(kept)
  staleLock(cleanedFirst)

  writeFileSync(
    join(signals, 'busy-target'),
    `${join(kept, 'owner.json')}\n${join(lateKept, 'owner.json')}`,
  )

  writeFileSync(join(signals, 'first-leftover'), cleanedFirst)

  writeFileSync(
    join(signals, 'late-leftover'),
    JSON.stringify({
      folders: [cleanedSecond, lateKept],
      owner: readFileSync(join(kept, 'owner.json'), 'utf8'),
    }),
  )

  const child = start('sync-denied-leftover-delete', lock, signals, home)
  expect(await output(child)).toBe('synced')

  const warnings = (await new Response(child.stderr).text())
    .trimEnd()
    .split('\n')

  expect(warnings).toEqual([warningFor(kept), warningFor(lateKept)])
  expect(existsSync(join(signals, 'first-cleaned'))).toBe(true)
  expect(existsSync(cleanedFirst)).toBe(false)
  expect(existsSync(cleanedSecond)).toBe(false)
  expect(existsSync(join(kept, 'owner.json'))).toBe(true)
  expect(existsSync(join(lateKept, 'owner.json'))).toBe(true)
})

test.skipIf(process.platform === 'win32')(
  'sync warns once for an undeletable leftover when the project path uses a symlink',
  async () => {
    const real = fixture()
    const links = directory('atlas-lock-link-')
    const linked = join(links, 'project')
    const home = directory('atlas-lock-home-')
    const signals = directory('atlas-lock-signals-')
    expect(run(real, 'init').code).toBe(0)
    symlinkSync(real, linked, 'dir')

    const suffix =
      '.atlas/.atlas-write-lock-00000000-0000-4000-8000-000000000001'

    const leftover = join(real, suffix)
    staleLock(leftover)
    writeFileSync(join(signals, 'busy-target'), join(leftover, 'owner.json'))

    const child = start(
      'sync-denied-leftover-delete',
      join(linked, '.atlas/.write-lock'),
      signals,
      home,
    )

    expect(await output(child)).toBe('synced')

    const warnings = (await new Response(child.stderr).text())
      .trimEnd()
      .split('\n')

    expect(warnings).toEqual([warningFor(join(linked, suffix))])
  },
)

test.each([
  ['update', 'update-denied-leftover-delete', 'updated'],
  ['skill remove', 'skill-remove-denied-leftover-delete', 'removed'],
] as const)(
  '%s warns once for an undeletable leftover across its two locks',
  async (_, mode, expected) => {
    const cwd = fixture()
    const home = directory('atlas-lock-home-')
    const signals = directory('atlas-lock-signals-')
    expect(run(cwd, 'init').code).toBe(0)

    const leftover = join(
      cwd,
      '.atlas/.atlas-write-lock-00000000-0000-4000-8000-000000000001',
    )

    staleLock(leftover)
    writeFileSync(join(signals, 'busy-target'), join(leftover, 'owner.json'))

    const child = start(mode, join(cwd, '.atlas/.write-lock'), signals, home)
    expect(await output(child)).toBe(expected)

    const warnings = (await new Response(child.stderr).text())
      .trimEnd()
      .split('\n')

    expect(warnings).toEqual([warningFor(leftover)])
  },
)

test('sync warns once when reading the leftover identity fails on one attempt only', async () => {
  const cwd = fixture()
  const home = directory('atlas-lock-home-')
  const signals = directory('atlas-lock-signals-')
  expect(run(cwd, 'init').code).toBe(0)

  const leftover = join(
    cwd,
    '.atlas/.atlas-write-lock-00000000-0000-4000-8000-000000000001',
  )

  staleLock(leftover)
  writeFileSync(join(signals, 'busy-target'), join(leftover, 'owner.json'))
  writeFileSync(join(signals, 'identity-target'), leftover)

  const child = start(
    'sync-identity-fails-once',
    join(cwd, '.atlas/.write-lock'),
    signals,
    home,
  )

  expect(await output(child)).toBe('synced')

  const warnings = (await new Response(child.stderr).text())
    .trimEnd()
    .split('\n')

  expect(warnings).toEqual([warningFor(leftover)])
})

test('sync warns once for each leftover even when two folders report the same identity', async () => {
  const cwd = fixture()
  const home = directory('atlas-lock-home-')
  const signals = directory('atlas-lock-signals-')
  expect(run(cwd, 'init').code).toBe(0)

  const first = join(
    cwd,
    '.atlas/.atlas-write-lock-00000000-0000-4000-8000-000000000001',
  )

  const second = join(
    cwd,
    '.atlas/.atlas-write-lock-00000000-0000-4000-8000-000000000002',
  )

  staleLock(first)
  staleLock(second)

  writeFileSync(
    join(signals, 'busy-target'),
    `${join(first, 'owner.json')}\n${join(second, 'owner.json')}`,
  )

  writeFileSync(join(signals, 'identity-target'), `${first}\n${second}`)

  const child = start(
    'sync-reused-identity',
    join(cwd, '.atlas/.write-lock'),
    signals,
    home,
  )

  expect(await output(child)).toBe('synced')

  const warnings = (await new Response(child.stderr).text())
    .trimEnd()
    .split('\n')
    .sort()

  expect(warnings).toEqual([warningFor(first), warningFor(second)].sort())
})

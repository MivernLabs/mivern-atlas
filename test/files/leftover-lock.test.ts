import {
  chmodSync,
  existsSync,
  lutimesSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { childEnvironment } from '../support/child-environment.ts'
import {
  diagnosticRow,
  folderDeleteCommand,
  homesSupport,
  linkDeleteCommand,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport
const { fixture, run } = skillsSupport
const name = '.atlas/.atlas-write-lock-00000000-0000-4000-8000-000000000000'

const message =
  'Atlas cannot read or remove this leftover lock folder, so it leaves it. Confirm that no Atlas command is running, then delete it.'

const pathMessage =
  'Atlas cannot remove this leftover lock path, so it leaves it. Confirm that no Atlas command is running, then delete it.'

const old = new Date(Date.now() - 120_000)
const windows = process.platform === 'win32'
const skipPermissions = windows || process.getuid?.() === 0

function project() {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)

  return { cwd, leftover: join(cwd, name) }
}

function leftoverLock() {
  const { cwd, leftover } = project()
  mkdirSync(leftover)

  return { cwd, leftover, owner: join(leftover, 'owner.json') }
}

function staleOwner(owner: string) {
  const child = Bun.spawnSync([process.execPath, '-e', ''], {
    env: childEnvironment({}),
  })

  expect(child.exitCode).toBe(0)
  writeFileSync(owner, JSON.stringify({ pid: child.pid, host: hostname() }))
}

function sync(cwd: string) {
  const result = run(cwd, 'sync')
  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)
}

function doctor(cwd: string) {
  const result = run(cwd, 'doctor')
  expect(result.code).toBe(0)

  return result.stdout
}

function expectDeleteFolder(cwd: string, leftover: string, warning = message) {
  expect(doctor(cwd)).toMatch(
    diagnosticRow(
      'warn',
      name,
      `${warning}\nTo delete it, run:\n  ${folderDeleteCommand(leftover)}`,
    ),
  )
}

test.each(['owner.json', 'claim-1.json'])(
  'sync keeps a leftover lock with a folder at %s and doctor names it',
  (entry) => {
    const { cwd, leftover, owner } = leftoverLock()

    if (entry !== 'owner.json') staleOwner(owner)

    const folder = join(leftover, entry)
    mkdirSync(folder)
    const file = join(folder, 'notes')
    writeFileSync(file, 'Keep me')
    utimesSync(folder, old, old)

    sync(cwd)
    expect(readFileSync(file, 'utf8')).toBe('Keep me')
    expectDeleteFolder(cwd, leftover)
  },
)

test.each(['file', 'folder'])(
  'sync keeps a leftover lock with an extra %s and doctor names it',
  (kind) => {
    const { cwd, leftover, owner } = leftoverLock()
    staleOwner(owner)

    const extra = join(leftover, 'notes')
    const file = kind === 'folder' ? join(extra, 'note.txt') : extra

    if (kind === 'folder') mkdirSync(extra)

    writeFileSync(file, 'Keep me')
    sync(cwd)
    expect(readFileSync(file, 'utf8')).toBe('Keep me')
    expectDeleteFolder(cwd, leftover)
  },
)

test.skipIf(skipPermissions)(
  'doctor names a read-only leftover lock folder that sync cannot remove',
  () => {
    const { cwd, leftover, owner } = leftoverLock()
    staleOwner(owner)

    chmodSync(leftover, 0o500)

    try {
      sync(cwd)
      expect(existsSync(owner)).toBe(true)
      expectDeleteFolder(cwd, leftover)
    } finally {
      chmodSync(leftover, 0o700)
    }
  },
)

test('sync keeps a file at the leftover lock path and doctor names it', () => {
  const { cwd, leftover } = project()
  writeFileSync(leftover, 'Keep me')

  sync(cwd)
  expect(readFileSync(leftover, 'utf8')).toBe('Keep me')
  expectDeleteFolder(cwd, leftover, pathMessage)
})

test('sync keeps a link at the leftover lock path and doctor gives a link-only command', () => {
  const { cwd, leftover } = project()
  const target = join(cwd, 'external')
  mkdirSync(target)
  const file = join(target, 'notes')
  writeFileSync(file, 'Keep me')
  symlinkSync(target, leftover, 'dir')

  sync(cwd)
  expect(readlinkSync(leftover)).toBeTruthy()
  expect(readFileSync(file, 'utf8')).toBe('Keep me')

  expect(doctor(cwd)).toMatch(
    diagnosticRow(
      'warn',
      name,
      `${pathMessage}\nTo delete the link, run:\n  ${linkDeleteCommand(leftover)}`,
    ),
  )
})

test.each([
  [
    'a foreign owner',
    { host: 'another-machine' },
    'This leftover lock folder came from another machine.',
  ],
  [
    'an owner without a machine identity',
    { machine: null },
    'Atlas cannot identify the machine that wrote this leftover lock folder.',
  ],
] as const)(
  'doctor gives shared-folder advice for %s',
  (_, fields, warning) => {
    const { cwd, leftover, owner } = leftoverLock()

    const contents = JSON.stringify({
      pid: process.pid,
      host: hostname(),
      ...fields,
    })

    writeFileSync(owner, contents)
    sync(cwd)
    expect(readFileSync(owner, 'utf8')).toBe(contents)

    expectDeleteFolder(
      cwd,
      leftover,
      `${warning} Confirm that no Atlas command is running on any machine that shares this folder, then delete it.`,
    )
  },
)

test('sync keeps a recent owner with no valid record and doctor names it', () => {
  const { cwd, leftover, owner } = leftoverLock()
  writeFileSync(owner, '')
  sync(cwd)
  expect(existsSync(owner)).toBe(true)
  expectDeleteFolder(cwd, leftover)
})

for (const live of ['owner.json', 'claim-1.json']) {
  test.skipIf(skipPermissions)(
    `doctor skips a live ${live} beside an unreadable entry`,
    () => {
      const { cwd, leftover } = leftoverLock()

      const unreadable = join(
        leftover,
        live === 'owner.json' ? 'claim-1.json' : 'owner.json',
      )

      const owner = JSON.stringify({ pid: process.pid, host: hostname() })

      for (const name of ['claim-1.json', 'owner.json'])
        writeFileSync(join(leftover, name), name === live ? owner : '')

      chmodSync(unreadable, 0o000)

      try {
        sync(cwd)
        expect(existsSync(unreadable)).toBe(true)
        expect(doctor(cwd)).not.toContain(name)
      } finally {
        chmodSync(unreadable, 0o600)
      }
    },
  )
}

const links = [
  ['file', 'file'],
  ['missing path', 'file'],
  ['folder', 'dir'],
] as const

function checkOwnerLink(
  kind: 'file' | 'missing path' | 'folder',
  type: 'file' | 'dir' | 'junction',
  entry = 'owner.json',
) {
  const { cwd, leftover, owner } = leftoverLock()
  const link = join(leftover, entry)
  const target = join(cwd, 'external')
  const file = kind === 'folder' ? join(target, 'notes') : target

  const contents =
    kind === 'file'
      ? JSON.stringify({ pid: process.pid, host: hostname() })
      : 'Keep me'

  if (kind === 'folder') mkdirSync(target)
  if (kind !== 'missing path') writeFileSync(file, contents)

  if (entry !== 'owner.json') staleOwner(owner)

  symlinkSync(target, link, type)

  if (!windows) lutimesSync(link, old, old)

  const output = doctor(cwd)

  if (windows) {
    expect(output).toMatch(diagnosticRow('warn', name, message))
    expect(output).toContain(linkDeleteCommand(link))
  } else {
    expect(output).not.toContain(name)
  }

  sync(cwd)
  expect(existsSync(leftover)).toBe(windows)

  if (windows) expect(readlinkSync(link)).toBeTruthy()
  if (kind === 'missing path') expect(existsSync(target)).toBe(false)
  else expect(readFileSync(file, 'utf8')).toBe(contents)
}

test.each(links)(
  'cleanup and doctor agree about an owner link to a %s',
  (kind, type) => checkOwnerLink(kind, type),
)

// Junctions are a Windows link type.
test.skipIf(!windows)(
  'cleanup keeps a claim junction and doctor names its link',
  () => {
    checkOwnerLink('folder', 'junction', 'claim-1.json')
  },
)

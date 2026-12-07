import { join } from 'node:path'
import { hostname } from 'node:os'
import { fileURLToPath } from 'node:url'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { childEnvironment } from '../support/child-environment.ts'
import {
  diagnosticRow,
  expectKilled,
  homesSupport,
  skillsSupport,
} from '../support/index.ts'
import { samePlace } from '../../src/files/index.ts'
import { terminalSymbols } from '../../src/terminal/index.ts'

const { test } = homesSupport
const { fixture, localSkill, run } = skillsSupport

const skillsModule = fileURLToPath(
  new URL('../../src/skills/index.ts', import.meta.url),
)

const locks = ['.write-lock', '.skill-write-lock']

// The pid of a process that has exited.
function exitedPid() {
  const child = Bun.spawnSync([process.execPath, '-e', ''], {
    env: childEnvironment({}),
  })

  expect(child.exitCode).toBe(0)

  return child.pid
}

function project() {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  return cwd
}

// A skill add killed with SIGKILL before it publishes leaves both locks with
// the pid of the killed process. A plain rerun takes them over.
test('a rerun takes over the write locks of a killed Atlas process', () => {
  const cwd = project()

  const child = Bun.spawnSync(
    [
      process.execPath,
      '-e',
      `import { installSkillLines } from ${JSON.stringify(skillsModule)};
await installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, () => process.kill(process.pid, "SIGKILL"));`,
    ],
    { env: childEnvironment({}), cwd },
  )

  // On Windows a kill exits with 1 like an error, which would print one.
  expect(child.stderr.toString()).toBe('')
  expectKilled(child)

  for (const lock of locks) {
    const owner = JSON.parse(
      readFileSync(join(cwd, '.atlas', lock, 'owner.json'), 'utf8'),
    )

    expect(owner).toMatchObject({ pid: child.pid, host: hostname() })
  }

  const sync = run(cwd, 'sync')
  expect(sync.stderr).toBe('')
  expect(sync.code).toBe(0)
  for (const lock of locks)
    expect(existsSync(join(cwd, '.atlas', lock))).toBe(false)

  expect(
    readdirSync(join(cwd, '.atlas')).filter((name) =>
      name.startsWith('.atlas-write-'),
    ),
  ).toEqual([])

  const add = run(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  expect(add.stderr).toBe('')
  expect(add.code).toBe(0)
})

test.each([
  ['a running process', () => ({ pid: process.pid, host: hostname() })],
  [
    'another machine',
    () => ({ pid: exitedPid(), host: `${hostname()}-elsewhere` }),
  ],
  ['no owner file', () => undefined],
])('a write lock of %s still blocks a command', (_, owner) => {
  const cwd = project()

  for (const lock of locks) {
    const folder = join(cwd, '.atlas', lock)
    mkdirSync(folder)
    const data = owner()

    if (data)
      writeFileSync(
        join(folder, 'owner.json'),
        JSON.stringify({ ...data, started: new Date().toISOString() }),
      )
  }

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain('Atlas has a write lock.')
  for (const lock of locks)
    expect(existsSync(join(cwd, '.atlas', lock))).toBe(true)
})

test('a stale skill write lock alone is taken over', () => {
  const cwd = project()
  const folder = join(cwd, '.atlas/.skill-write-lock')
  mkdirSync(folder)

  writeFileSync(
    join(folder, 'owner.json'),
    JSON.stringify({
      pid: exitedPid(),
      host: hostname(),
      started: new Date().toISOString(),
    }),
  )

  const add = run(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  expect(add.stderr).toBe('')
  expect(add.code).toBe(0)
  expect(existsSync(folder)).toBe(false)
})

// The next command takes over a lock whose process stopped on this machine,
// so doctor warns instead of failing and gives no removal step.
test('doctor warns that the next command takes over a stale write lock', () => {
  const cwd = project()

  for (const lock of locks) {
    const folder = join(cwd, '.atlas', lock)
    mkdirSync(folder)

    writeFileSync(
      join(folder, 'owner.json'),
      JSON.stringify({
        pid: exitedPid(),
        host: hostname(),
        started: new Date().toISOString(),
      }),
    )
  }

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(0)

  for (const lock of locks)
    expect(doctor.stdout).toMatch(
      diagnosticRow(
        'warn',
        `.atlas/${lock}`,
        `Atlas has a write lock of a process that no longer runs on this machine. The next Atlas command takes it over.`,
      ),
    )

  expect(doctor.stdout).not.toContain(terminalSymbols().fail)
})

// Doctor promises a takeover only when the next command takes the lock
// over: the folder holds only owner and claim files, and the newest claim
// belongs to a stopped process.
test.each([
  [
    'a file Atlas did not write',
    (folder: string) => writeFileSync(join(folder, '.DS_Store'), ''),
  ],
  [
    'a claim of a running process',
    (folder: string) =>
      writeFileSync(
        join(folder, 'claim-1.json'),
        JSON.stringify({
          pid: process.pid,
          host: hostname(),
          started: new Date().toISOString(),
        }),
      ),
  ],
])('doctor fails for a stale write lock that holds %s', (_, add) => {
  for (const lock of locks) {
    const cwd = project()
    const folder = join(cwd, '.atlas', lock)
    mkdirSync(folder)

    writeFileSync(
      join(folder, 'owner.json'),
      JSON.stringify({
        pid: exitedPid(),
        host: hostname(),
        started: new Date().toISOString(),
      }),
    )

    add(folder)

    const doctor = run(cwd, 'doctor')
    expect(doctor.stdout).not.toContain('takes it over')
    expect(doctor.stdout).toMatch(diagnosticRow('fail', `.atlas/${lock}`))

    const sync = run(cwd, 'sync')
    expect(sync.code).toBe(1)

    expect(sync.stderr).toContain(
      lock === '.write-lock'
        ? 'Atlas has a write lock.'
        : 'Atlas has a skill write lock.',
    )
  }
})

// Root can create subdirectories even when the parent has no write bits.
test.skipIf(process.getuid?.() === 0)(
  'doctor and sync name the write lock parent when it cannot accept a new folder',
  () => {
    const cwd = project()
    const folder = join(cwd, '.atlas')
    const mode = statSync(folder).mode

    function acl(action: string, permission: string) {
      const result = Bun.spawnSync(['icacls.exe', folder, action, permission], {
        env: childEnvironment({}),
      })

      expect(result.exitCode).toBe(0)
    }

    if (process.platform === 'win32') {
      // A read-only directory attribute does not prevent creation on Windows.
      // Deny the right to create subdirectories on this folder alone.
      acl('/deny', '*S-1-1-0:(AD)')
    } else {
      chmodSync(folder, 0o555)
    }

    try {
      const doctor = run(cwd, 'doctor', '--json')
      expect(doctor.code).toBe(1)

      const rows = JSON.parse(doctor.stdout)

      const lock = rows.find(
        (row: { file: string }) => row.file === '.atlas/.write-lock',
      )

      expect(lock.level).toBe('fail')

      const match =
        /^Atlas cannot create a write lock in "([^"]+)"\. Grant permission to create folders there, then rerun the command\.$/.exec(
          lock.message,
        )

      const parent = match?.[1]

      expect(parent && samePlace(parent, folder)).toBe(true)

      const sync = run(cwd, 'sync')
      expect(sync.code).toBe(1)
      expect(sync.stderr).toContain(lock.message)
      expect(sync.stderr).not.toContain('.atlas-write-lock-')

      const dryRun = run(cwd, 'sync', '--dry-run')

      expect(dryRun.code).toBe(0)
      expect(dryRun.stderr).toBe('')
    } finally {
      if (process.platform === 'win32') acl('/remove:d', '*S-1-1-0')
      else chmodSync(folder, mode)
    }
  },
)

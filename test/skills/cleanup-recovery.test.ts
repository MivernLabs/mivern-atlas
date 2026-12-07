import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  chmodSync,
  lstatSync,
  writeFileSync,
  readdirSync,
  existsSync,
  readFileSync,
  rmSync,
  mkdirSync,
  renameSync,
  symlinkSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { childEnvironment } from '../support/child-environment.ts'
import { prepareSkillSync } from '../../src/skills/index.ts'
import { homesSupport, shownPath, skillsSupport } from '../support/index.ts'
import { interruptedRecovery } from '../support/staging-recovery.ts'

const { test } = homesSupport
const { fixture, localSkill, run, instructions } = skillsSupport

// A file path, because a URL pathname names no drive on Windows.
const skillsModule = fileURLToPath(
  new URL('../../src/skills/index.ts', import.meta.url),
)

const updated = instructions + '\nUpdated.\n'

// Windows has no atomic exchange, so it always takes the two-step swap, which
// leaves the former copy in previous. The exchange leaves it in staged.
const swaps = [
  { swap: 'two-step', former: 'previous', hook: 'exchange: () => false,' },
  ...(process.platform === 'win32'
    ? []
    : [{ swap: 'exchange', former: 'staged', hook: '' }]),
]

// Publishes an update, then stops the process after cleanup removes the first
// entry of the former copy. Cleanup removes entries in reverse order, so
// SKILL.md goes before the ownership marker.
function interruptCleanup(hook: string) {
  const cwd = fixture()
  const source = localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  writeFileSync(join(source, 'SKILL.md'), updated)

  const child = Bun.spawnSync(
    [
      process.execPath,
      '-e',
      `
    import { installSkillLines } from ${JSON.stringify(skillsModule)};
    await installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, {
      ${hook}
      afterRemove: () => process.exit(75),
    });
  `,
    ],
    { env: childEnvironment({}), cwd },
  )

  expect(child.exitCode).toBe(75)

  // skill add holds the manifest lock as well, so the stopped process left both.
  for (const lock of ['.skill-write-lock', '.write-lock'])
    rmSync(join(cwd, '.atlas', lock), { recursive: true })

  const base = join(cwd, '.agents/skills')

  const staging = join(
    base,
    readdirSync(base).find((name) => name.startsWith('.atlas-staging-'))!,
  )

  return { cwd, target: join(base, 'review-check'), staging }
}

for (const { swap, former, hook } of swaps) {
  test(`sync finishes a ${swap} cleanup interrupted after a partial removal`, () => {
    const { cwd, target, staging } = interruptCleanup(hook)
    const records = join(cwd, '.atlas/skill-transactions')

    expect(readdirSync(staging)).toEqual([former])
    expect(existsSync(join(staging, former, 'SKILL.md'))).toBe(false)
    expect(existsSync(join(staging, former, '.atlas-skill.json'))).toBe(true)
    expect(readFileSync(join(target, 'SKILL.md'), 'utf8')).toBe(updated)
    const record = readdirSync(records)
    expect(record).toHaveLength(1)

    expect(
      JSON.parse(readFileSync(join(records, record[0]!), 'utf8')).cleaning,
    ).toBe(true)

    const doctor = run(cwd, 'doctor')
    expect(doctor.code).toBe(0)

    expect(doctor.stdout).toContain(
      'Recorded skill install has unfinished cleanup. atlas sync finishes cleanup or names the entry that blocks it.',
    )

    const preview = run(cwd, 'sync', '--dry-run')
    expect(preview.code).toBe(0)
    expect(preview.stdout).toContain('Would recover recorded skill publication')
    expect(existsSync(staging)).toBe(true)
    const sync = run(cwd, 'sync')
    expect(sync.code).toBe(0)
    expect(sync.stdout).toContain('Recovered recorded skill publication')
    expect(existsSync(staging)).toBe(false)
    expect(readdirSync(records)).toEqual([])

    // The stopped command never saved its lock, so sync then returns the copy
    // to the locked revision.
    expect(sync.stdout).toContain(
      `update: ${relative(cwd, target).replaceAll('\\', '/')}`,
    )

    expect(readFileSync(join(target, 'SKILL.md'), 'utf8')).toBe(instructions)
    expect(run(cwd, 'doctor').code).toBe(0)
  })

  test.each(['keep.txt', `${former}/SKILL.md`, `${former}/.atlas-skill.json`])(
    `sync preserves an unexpected or modified entry at %s after an interrupted ${swap} cleanup`,
    (changed) => {
      const { cwd, staging } = interruptCleanup(hook)
      writeFileSync(join(staging, changed), 'Keep for manual recovery.\n')
      const result = run(cwd, 'sync')
      expect(result.code).toBe(1)
      expect(result.stderr).toContain('for manual recovery')

      expect(readFileSync(join(staging, changed), 'utf8')).toBe(
        'Keep for manual recovery.\n',
      )

      expect(readdirSync(join(cwd, '.atlas/skill-transactions'))).toHaveLength(
        1,
      )
    },
  )
}

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'sync keeps a cleaning journal when access changes after planning',
  async () => {
    const { cwd, staging } = interruptCleanup('exchange: () => false,')
    const previous = join(staging, 'previous')
    const records = join(cwd, '.atlas/skill-transactions')
    const mode = lstatSync(staging).mode
    const sync = await prepareSkillSync(cwd, { scope: 'project', flags: '' })
    const stop = `Atlas cannot remove the staging entry ${shownPath(previous)} (EACCES). Atlas keeps the journal. Restore access to the entry and its parent folder. Then run atlas sync.`

    expect(run(cwd, 'sync', '--dry-run').code).toBe(0)

    try {
      await expect(
        sync.withWrite(new Set(), async () =>
          sync.apply(sync.validate(), {
            afterRemove: () => chmodSync(staging, 0o500),
          }),
        ),
      ).rejects.toThrow(stop)

      const [record] = readdirSync(records)
      expect(record).toBeDefined()

      expect(
        JSON.parse(readFileSync(join(records, record!), 'utf8')).cleaning,
      ).toBe(true)

      const doctor = run(cwd, 'doctor')
      expect(doctor.code).toBe(1)

      expect(doctor.stdout).toContain(
        `Recorded skill install stops atlas sync. ${stop}`,
      )
    } finally {
      chmodSync(staging, mode & 0o7777)
    }

    const doctor = run(cwd, 'doctor')

    expect(doctor.stdout).toContain(
      'Recorded skill install has unfinished cleanup. atlas sync finishes cleanup or names the entry that blocks it.',
    )

    expect(run(cwd, 'sync').code).toBe(0)
    expect(readdirSync(records)).toEqual([])
  },
)

for (const { kind, replacement } of [
  { kind: 'install', replacement: false },
  { kind: 'removal', replacement: false },
  { kind: 'removal', replacement: true },
] as const) {
  test.skipIf(process.platform !== 'darwin')(
    `an immutable staging entry leaves ${kind} cleanup unfinished${replacement ? ' with a replacement at the destination' : ''}`,
    () => {
      const { cwd, journal, stage } = interruptedRecovery({
        kind,
        layout: 'project',
        phase: 'cleanup',
      })

      const entry = join(stage, 'previous', '.atlas-skill.json')
      const destination = join(dirname(stage), 'review-check')
      const userFile = join(destination, 'notes.txt')

      if (replacement) {
        mkdirSync(destination)
        writeFileSync(userFile, 'Keep this file.')
      }

      expect(
        Bun.spawnSync(['/usr/bin/chflags', 'uchg', entry], {
          env: childEnvironment({}),
        }).exitCode,
      ).toBe(0)

      try {
        const preview = run(cwd, 'sync', '--dry-run')
        expect(preview.code).toBe(0)

        const leaves = 'Would leave what now sits at that path as it is.'

        if (replacement) expect(preview.stderr).toContain(leaves)

        const sync = run(cwd, 'sync')
        expect(sync.code).toBe(1)

        expect(sync.stderr).toContain(
          `Atlas cannot remove the staging entry ${shownPath(entry)} (EPERM). Atlas keeps the journal.`,
        )

        expect(existsSync(journal)).toBe(true)

        const doctor = run(cwd, 'doctor')
        expect(doctor.code).toBe(0)

        expect(doctor.stdout).toContain(
          `Recorded skill ${kind} has unfinished cleanup. atlas sync finishes cleanup or names the entry that blocks it.`,
        )

        if (replacement) expect(doctor.stdout).toContain(leaves)
      } finally {
        if (existsSync(entry)) {
          expect(
            Bun.spawnSync(['/usr/bin/chflags', 'nouchg', entry], {
              env: childEnvironment({}),
            }).exitCode,
          ).toBe(0)
        }
      }

      expect(run(cwd, 'sync').code).toBe(0)
      expect(existsSync(journal)).toBe(false)

      if (replacement)
        expect(readFileSync(userFile, 'utf8')).toBe('Keep this file.')
    },
  )
}

test.skipIf(process.platform !== 'darwin')(
  'doctor reports unfinished cleanup for a kept removal under a linked host folder',
  () => {
    const { cwd, journal, stage } = interruptedRecovery({
      kind: 'removal',
      layout: 'project',
      phase: 'afterWrite',
    })

    const host = dirname(stage)
    const moved = join(cwd, 'moved-skills')
    renameSync(host, moved)
    symlinkSync(moved, host, 'dir')

    expect(
      Bun.spawnSync(['/usr/bin/chflags', 'uchg', stage], {
        env: childEnvironment({}),
      }).exitCode,
    ).toBe(0)

    try {
      const preview = run(cwd, 'sync', '--dry-run')
      expect(preview.code).toBe(0)

      expect(preview.stderr).toContain(
        'because its path now leads through a link.',
      )

      const sync = run(cwd, 'sync')
      expect(sync.code).toBe(1)

      expect(sync.stderr).toContain(
        `Atlas cannot remove the staging entry ${shownPath(stage)} (EPERM). Atlas keeps the journal.`,
      )

      expect(existsSync(journal)).toBe(true)

      const doctor = run(cwd, 'doctor')
      expect(doctor.code).toBe(0)

      expect(doctor.stdout).toContain(
        'Recorded skill removal has unfinished cleanup. atlas sync finishes cleanup or names the entry that blocks it.',
      )
    } finally {
      if (existsSync(stage)) {
        expect(
          Bun.spawnSync(['/usr/bin/chflags', 'nouchg', stage], {
            env: childEnvironment({}),
          }).exitCode,
        ).toBe(0)
      }
    }

    expect(run(cwd, 'sync').code).toBe(0)
    expect(existsSync(journal)).toBe(false)
    expect(existsSync(join(moved, 'review-check', 'SKILL.md'))).toBe(true)
  },
)

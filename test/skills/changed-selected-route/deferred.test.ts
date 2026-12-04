import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import {
  diagnosticRow,
  homesSupport,
  shownPath,
  skillsSupport,
  withoutAccess,
} from '../../support/index.ts'
import {
  loadNote,
  moveRouteToLockOnly,
  namedSkill,
  syncCommand,
  syncFailure,
} from './helpers.ts'

const { test } = homesSupport

const { installedCopy, interrupt, run, success } = skillsSupport

const skipAccess = process.getuid?.() === 0

function stopRecord(root: string): void {
  const folder = join(root, '.atlas/skill-transactions')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, '00000000-0000-0000-0000-000000000001.json'), '{}')
}

test.skipIf(skipAccess)(
  'doctor defers a changed-route warning when an inactive route sharing the destination denies access',
  () => {
    const { cwd, root, flags, base, copy, records } = installedCopy(
      'user',
      true,
    )

    const empty = join(root, 'empty-skills')
    const kiro = join(root, '.kiro')

    mkdirSync(empty)
    mkdirSync(kiro, { recursive: true })
    symlinkSync(join(root, '.agents/skills'), join(kiro, 'skills'), 'dir')

    const installsPath = records[2]!
    const installs = JSON.parse(readFileSync(installsPath, 'utf8'))

    installs.skills['review-check'].push({
      ...installs.skills['review-check'][0],
      requested: '.kiro/skills/review-check',
    })

    writeFileSync(installsPath, JSON.stringify(installs))

    rmSync(base)
    symlinkSync(empty, base, 'dir')

    withoutAccess(kiro, () => {
      const doctor = run(cwd, 'doctor', ...flags)
      const dry = run(cwd, 'sync', '--dry-run', ...flags)
      const sync = run(cwd, 'sync', ...flags)

      expect(dry.code).toBe(1)
      expect(sync.code).toBe(1)
      expect(doctor.code).toBe(1)
      expect(doctor.stderr).toBe('')

      const message = syncFailure(sync)

      expect(syncFailure(dry)).toBe(message)
      expect(message).toContain('.kiro/skills/review-check')

      expect(doctor.stdout).toMatch(
        diagnosticRow('fail', '~/.kiro/skills/review-check', `${message}\n`),
      )

      // Where the denied folder also stops sync's guidance plan, the kiro
      // guidance file is the last stop. On Windows the plan still writes it,
      // so the route is the last stop.
      const route = '~/.kiro/skills/review-check'
      const guidance = '~/.kiro/steering/AGENTS.md'

      const guidanceStops = diagnosticRow(
        'warn',
        guidance,
        `atlas sync stops at ${route} first. After you fix it, atlas sync stops here.`,
      ).test(doctor.stdout)

      expect(guidanceStops).toBe(process.platform !== 'win32')
      const last = guidanceStops ? guidance : route

      expect(doctor.stdout).toMatch(
        diagnosticRow(
          'warn',
          '~/.agents/skills/review-check/SKILL.md',
          `The selected host path for skill "review-check" now resolves to ${shownPath(join(empty, 'review-check'))}. Atlas found the recorded copy at ${shownPath(realpathSync(copy))}. atlas sync stops at ${last} first. After you fix it, ${syncCommand('user', root)} drops this record because its recorded route changed. ${loadNote}\n`,
        ),
      )

      expect(doctor.stdout).not.toContain('changed during reconciliation')
    })
  },
)

test('doctor does not defer changed-route advice without a user guidance profile when an unrelated install record is invalid', () => {
  const { cwd, root, flags, base, copy, records } = installedCopy('user', true)
  const empty = join(root, 'empty-skills')

  rmSync(join(root, '.atlas/atlas.json'))
  mkdirSync(empty)
  rmSync(base)
  symlinkSync(empty, base, 'dir')

  const installsPath = records[2]!
  const installs = JSON.parse(readFileSync(installsPath, 'utf8'))

  installs.skills.unrelated = [
    {
      requested: '.agents/other/unrelated',
      destination: '.agents/other/unrelated',
    },
  ]

  writeFileSync(installsPath, JSON.stringify(installs))

  const doctor = run(cwd, 'doctor', ...flags)
  const dry = run(cwd, 'sync', '--dry-run', ...flags)
  const sync = run(cwd, 'sync', ...flags)

  // Sync never checks the unrelated route, so doctor warns on it and passes.
  expect(dry.code).toBe(0)
  expect(sync.code).toBe(0)
  expect(doctor.code).toBe(0)
  expect(doctor.stderr).toBe('')

  expect(dry.stderr).toContain(
    `Would drop the skill install record because its recorded route changed. Atlas found the recorded copy at ${shownPath(realpathSync(copy))}.`,
  )

  expect(sync.stderr).toContain(
    `Dropped the skill install record because its recorded route changed. Atlas found the recorded copy at ${shownPath(realpathSync(copy))}.`,
  )

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      '~/.agents/skills/review-check/SKILL.md',
      `The selected host path for skill "review-check" now resolves to ${shownPath(join(empty, 'review-check'))}. Atlas found the recorded copy at ${shownPath(realpathSync(copy))}. ${syncCommand('user', root)} drops this record because its recorded route changed. ${loadNote}\n`,
    ),
  )

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      '~/.agents/other/unrelated',
      'Invalid recorded path for skill "unrelated"',
    ),
  )

  expect(doctor.stdout).not.toContain('atlas sync stops on another record.')
  expect(existsSync(join(empty, 'review-check/SKILL.md'))).toBe(true)
})

test.skipIf(skipAccess)(
  'doctor does not defer changed-route advice without a user guidance profile for a skipped Codex route crossing unreadable Kiro',
  () => {
    const { cwd, root, flags, base, copy } = installedCopy('user', true)
    const empty = join(root, 'empty-skills')
    const kiro = join(root, '.kiro')

    namedSkill(cwd, 'codex-only')
    mkdirSync(join(root, '.codex'), { recursive: true })
    success(cwd, 'skill', 'add', './codex-only', '--host', 'codex', ...flags)
    moveRouteToLockOnly(root, 'codex-only')

    const lockPath = join(root, '.atlas/atlas.skills.lock.json')
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
    lock.skills['codex-only'].paths[0].requested = '.kiro/skills/codex-only'
    writeFileSync(lockPath, JSON.stringify(lock))

    rmSync(join(root, '.codex'), { recursive: true })
    rmSync(join(root, '.atlas/atlas.json'))
    mkdirSync(kiro, { recursive: true })
    mkdirSync(empty)
    rmSync(base)
    symlinkSync(empty, base, 'dir')

    withoutAccess(kiro, () => {
      const doctor = run(cwd, 'doctor', ...flags)
      const dry = run(cwd, 'sync', '--dry-run', ...flags)
      const sync = run(cwd, 'sync', ...flags)

      // Sync skips the Codex route, so doctor passes as sync does.
      expect(dry.code).toBe(0)
      expect(sync.code).toBe(0)
      expect(doctor.code).toBe(0)
      expect(doctor.stderr).toBe('')

      expect(doctor.stdout).toMatch(
        diagnosticRow(
          'warn',
          '~/.agents/skills/review-check/SKILL.md',
          `The selected host path for skill "review-check" now resolves to ${shownPath(join(empty, 'review-check'))}. Atlas found the recorded copy at ${shownPath(realpathSync(copy))}. ${syncCommand('user', root)} drops this record because its recorded route changed. ${loadNote}\n`,
        ),
      )

      expect(doctor.stdout).not.toContain('atlas sync stops on another record.')
      expect(existsSync(join(empty, 'review-check/SKILL.md'))).toBe(true)
    })
  },
)

test('doctor reports only the stopping journal when a removal journal stops on a changed selected copy', () => {
  const { cwd, root, flags, base } = installedCopy('user', true)
  const agents = join(root, '.agents/skills')
  const empty = join(root, 'empty-skills')

  interrupt(
    cwd,
    `removeSkill(process.cwd(), "review-check", { scope: "user", home: ${JSON.stringify(root)} }, { afterWrite: () => process.exit(75) })`,
    root,
  )

  const [stageName] = readdirSync(agents).filter((name) =>
    name.startsWith('.atlas-staging-'),
  )

  expect(stageName).toBeDefined()

  const staging = join(agents, stageName!)
  const movedStaging = join(root, 'moved-staging')
  renameSync(staging, movedStaging)
  symlinkSync(movedStaging, staging, 'dir')

  mkdirSync(empty)
  rmSync(base)
  symlinkSync(empty, base, 'dir')

  const doctor = run(cwd, 'doctor', ...flags)
  const sync = run(cwd, 'sync', ...flags)

  expect(sync.code).toBe(1)
  expect(doctor.code).toBe(1)
  expect(doctor.stderr).toBe('')
  expect(doctor.stdout).toContain('Recorded skill removal stops atlas sync.')
  expect(doctor.stdout).not.toContain('changed during reconciliation')
  expect(doctor.stdout).not.toContain('drops this record')
})

test('doctor defers a changed selected route when another record stops sync', () => {
  const { cwd, root, flags, base, copy } = installedCopy('user', true)
  const empty = join(root, 'empty-skills')

  mkdirSync(empty)
  rmSync(base)
  symlinkSync(empty, base, 'dir')
  stopRecord(root)

  const doctor = run(cwd, 'doctor', ...flags)
  const sync = run(cwd, 'sync', ...flags)

  expect(doctor.code).toBe(1)
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain('Cannot verify skill transaction record')

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      '~/.agents/skills/review-check/SKILL.md',
      `The selected host path for skill "review-check" now resolves to ${shownPath(join(empty, 'review-check'))}. Atlas found the recorded copy at ${shownPath(realpathSync(copy))}. atlas sync stops at ~/.atlas/skill-transactions/00000000-0000-0000-0000-000000000001.json first. After you fix it, ${syncCommand('user', root)} drops this record because its recorded route changed. ${loadNote}\n`,
    ),
  )

  expect(doctor.stdout).not.toContain('changed during reconciliation')
})

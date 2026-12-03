import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { terminalSymbols } from '../../src/terminal/index.ts'
import {
  diagnosticRow,
  homesSupport,
  shellArgument,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport

const { installedCopy, instructions, interrupt, run, selectProjectHosts } =
  skillsSupport

const content = 'Keep this file.\n'

function syncError(result: { stderr: string }): string {
  const prefix = `${terminalSymbols().fail} `

  const line = result.stderr
    .trim()
    .split('\n')
    .find((entry) => entry.startsWith(prefix))

  expect(line).toBeDefined()

  return line!.slice(prefix.length)
}

function expectDoctorMatchesSync(options: {
  cwd: string
  flags: string[]
  rowFile: string
  base: string
}): void {
  const { cwd, flags, rowFile, base } = options
  const doctor = run(cwd, 'doctor', ...flags)
  const dry = run(cwd, 'sync', '--dry-run', ...flags)
  const sync = run(cwd, 'sync', ...flags)

  expect(dry.code).toBe(1)
  expect(sync.code).toBe(1)
  expect(doctor.code).toBe(1)
  expect(doctor.stderr).toBe('')

  const message = syncError(sync)

  expect(syncError(dry)).toBe(message)

  expect(message).toBe(
    `Skill "review-check" did not sync. Skill destination "${shownPath(base)}" must be a real directory.`,
  )

  expect(doctor.stdout).toMatch(diagnosticRow('fail', rowFile, `${message}\n`))
  expect(doctor.stdout).not.toContain('changed during reconciliation')
}

function switchToCodex(
  cwd: string,
  root: string,
  scope: 'user' | 'project',
  records: readonly string[],
): void {
  if (scope === 'project') {
    selectProjectHosts(cwd, ['codex'])

    return
  }

  mkdirSync(join(root, '.codex'))

  const manifest = JSON.parse(readFileSync(records[0]!, 'utf8'))
  manifest.skills['review-check'].hosts = ['codex']
  writeFileSync(records[0]!, JSON.stringify(manifest))
}

function stopRecord(root: string): void {
  const folder = join(root, '.atlas/skill-transactions')

  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, '00000000-0000-0000-0000-000000000001.json'), '{}')
}

test.each(['plain', 'linked'] as const)(
  'doctor matches sync in user scope when a %s host skill folder links to a regular file',
  (layout) => {
    const { cwd, root, flags, base } = installedCopy(
      'user',
      layout === 'linked',
    )

    const target = join(root, 'plain-file')
    writeFileSync(target, content)

    if (layout === 'linked') rmSync(base)
    else renameSync(base, join(root, 'skills-aside'))

    symlinkSync(target, base, 'file')

    const rowFile =
      layout === 'linked'
        ? '~/.agents/skills/review-check/SKILL.md'
        : '~/.claude/skills/review-check/SKILL.md'

    expectDoctorMatchesSync({ cwd, flags, rowFile, base })
    expect(readFileSync(target, 'utf8')).toBe(content)
  },
)

test('doctor matches sync after an unstarted update when the host skill folder links to a regular file', () => {
  const { cwd, root, flags, base } = installedCopy('user')
  const source = join(cwd, 'review-check/SKILL.md')
  const target = join(root, 'plain-file')

  writeFileSync(source, instructions + '\nUpdated.\n')

  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./review-check", { scope: "user", home: ${JSON.stringify(root)}, hosts: ["claude"] }, undefined, { afterStaging: () => process.exit(75) })`,
    root,
  )

  renameSync(base, join(root, 'skills-aside'))
  writeFileSync(target, content)
  symlinkSync(target, base, 'file')

  expectDoctorMatchesSync({
    cwd,
    flags,
    rowFile: '~/.claude/skills/review-check/SKILL.md',
    base,
  })

  expect(readFileSync(target, 'utf8')).toBe(content)
})

test.each(['user', 'project'] as const)(
  'doctor matches sync in %s scope when the host skill folder is a regular file',
  (scope) => {
    const { cwd, root, flags, base } = installedCopy(scope)

    renameSync(base, join(root, 'skills-aside'))
    writeFileSync(base, content)

    const rowFile =
      scope === 'user'
        ? '~/.claude/skills/review-check/SKILL.md'
        : '.claude/skills/review-check/SKILL.md'

    expectDoctorMatchesSync({ cwd, flags, rowFile, base })
    expect(readFileSync(base, 'utf8')).toBe(content)
  },
)

test.each(['user', 'project'] as const)(
  'doctor matches sync in %s scope when a retiring host skill folder resolves to a file',
  (scope) => {
    const { cwd, root, flags, base, records } = installedCopy(scope)

    switchToCodex(cwd, root, scope, records)
    renameSync(base, join(root, 'skills-aside'))

    if (scope === 'user') {
      const target = join(root, 'plain-file')
      writeFileSync(target, content)
      symlinkSync(target, base, 'file')
    } else {
      writeFileSync(base, content)
    }

    const rowFile =
      scope === 'user'
        ? '~/.claude/skills/review-check/SKILL.md'
        : '.claude/skills/review-check/SKILL.md'

    expectDoctorMatchesSync({ cwd, flags, rowFile, base })
  },
)

test.each(['user', 'project'] as const)(
  'doctor fails on a blocked retiring host folder file when another target stops sync in %s scope',
  (scope) => {
    const { cwd, root, flags, base, copy, records } = installedCopy(scope)
    const blockerDir = join(root, '.agents/skills')
    const blocker = join(blockerDir, 'review-check')

    switchToCodex(cwd, root, scope, records)
    renameSync(base, join(root, 'skills-aside'))
    writeFileSync(base, content)
    mkdirSync(blockerDir, { recursive: true })
    writeFileSync(blocker, content)

    const doctor = run(cwd, 'doctor', ...flags)
    const dry = run(cwd, 'sync', '--dry-run', ...flags)
    const sync = run(cwd, 'sync', ...flags)

    expect(dry.code).toBe(1)
    expect(sync.code).toBe(1)
    expect(doctor.code).toBe(1)
    expect(doctor.stderr).toBe('')

    const syncCommand =
      scope === 'user'
        ? `atlas sync --scope user --home ${shellArgument(root)}`
        : 'atlas sync'

    const obstruction = `A file occupies the skill copy path ${shownPath(blocker)}. Move the file aside.`
    const expectedSync = `${obstruction} Then run ${syncCommand}.`
    const message = syncError(sync)

    expect(syncError(dry)).toBe(message)
    expect(message).toBe(expectedSync)

    const prefix = scope === 'user' ? '~/' : ''
    const claudeRow = `${prefix}.claude/skills/review-check/SKILL.md`
    const retirementError = `Skill "review-check" did not sync. Skill destination "${shownPath(base)}" must be a real directory.`

    expect(doctor.stdout).toMatch(
      diagnosticRow(
        'fail',
        `${prefix}.agents/skills/review-check`,
        `${message}\n`,
      ),
    )

    expect(doctor.stdout).toMatch(
      diagnosticRow(
        'fail',
        claudeRow,
        `The skill is no longer selected for the recorded copy at ${shownPath(copy)}. atlas sync stops before it plans this retirement. ${obstruction} Then run ${syncCommand}. atlas sync changes no skill while a selected skill fails to load or to plan its install. The next atlas sync then fails here. ${retirementError}\n`,
      ),
    )

    expect(doctor.stdout).not.toContain('changed during reconciliation')
    expect(readFileSync(base, 'utf8')).toBe(content)
    expect(readFileSync(blocker, 'utf8')).toBe(content)

    renameSync(blocker, join(root, 'blocker-aside'))

    expectDoctorMatchesSync({ cwd, flags, rowFile: claudeRow, base })
    expect(readFileSync(base, 'utf8')).toBe(content)
  },
)

test.each(['user', 'project'] as const)(
  'doctor prefixes a blocked retiring host folder failure when another record stops sync in %s scope',
  (scope) => {
    const { cwd, root, flags, base, copy, records } = installedCopy(scope)
    const blockerDir = join(root, '.agents/skills')
    const blocker = join(blockerDir, 'review-check')

    switchToCodex(cwd, root, scope, records)
    renameSync(base, join(root, 'skills-aside'))
    writeFileSync(base, content)
    mkdirSync(blockerDir, { recursive: true })
    writeFileSync(blocker, content)
    stopRecord(root)

    const doctor = run(cwd, 'doctor', ...flags)
    const sync = run(cwd, 'sync', ...flags)

    expect(sync.code).toBe(1)
    expect(sync.stderr).toContain('Cannot verify skill transaction record')
    expect(doctor.code).toBe(1)
    expect(doctor.stderr).toBe('')

    const syncCommand =
      scope === 'user'
        ? `atlas sync --scope user --home ${shellArgument(root)}`
        : 'atlas sync'

    const obstruction = `A file occupies the skill copy path ${shownPath(blocker)}. Move the file aside.`
    const prefix = scope === 'user' ? '~/' : ''
    const retirementError = `Skill "review-check" did not sync. Skill destination "${shownPath(base)}" must be a real directory.`

    expect(doctor.stdout).toMatch(
      diagnosticRow(
        'fail',
        `${prefix}.claude/skills/review-check/SKILL.md`,
        `The skill is no longer selected for the recorded copy at ${shownPath(copy)}. atlas sync stops on another record. After you fix that record, atlas sync stops before it plans this retirement. ${obstruction} Then run ${syncCommand}. atlas sync changes no skill while a selected skill fails to load or to plan its install. The next atlas sync then fails here. ${retirementError}\n`,
      ),
    )

    expect(doctor.stdout).not.toContain('changed during reconciliation')
  },
)

import { join } from 'node:path'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import * as skillsSupport from './skills.ts'
import { shownPath } from './shown-path.ts'

const { fixture, homeFixture, interrupt, localSkill, run, success } =
  skillsSupport

type RecoveryKind = 'install' | 'removal'

type InterruptedRecovery = {
  kind: RecoveryKind
  cwd: string
  base: string
  host: string
  scope: string[]
  records: string
  journal: string
  before: string
  stage: string
  message: string
}

export function interruptedRecovery(
  fixtureOptions: {
    kind?: RecoveryKind
    layout?: 'user' | 'project'
    phase?: 'default' | 'cleanup' | 'afterWrite' | 'unstarted'
    nested?: boolean
  } = {},
): InterruptedRecovery {
  const {
    kind = 'install',
    layout = 'user',
    phase = 'default',
    nested = false,
  } = fixtureOptions

  const partialCleanup = phase === 'cleanup'
  const cwd = fixture()
  const base = layout === 'user' ? join(homeFixture(), 'atlas home') : cwd
  const host = layout === 'user' ? 'claude' : 'codex'
  const scope = layout === 'user' ? ['--scope', 'user', '--home', base] : []

  if (layout === 'user') mkdirSync(base)

  const source = localSkill(cwd)

  if (nested) {
    const sub = join(source, 'sub')
    mkdirSync(sub)
    writeFileSync(join(sub, 'a.txt'), 'First file.\n')
    writeFileSync(join(sub, 'b.txt'), 'Second file.\n')
  }

  success(cwd, 'init', ...scope)

  const options =
    layout === 'user'
      ? `scope: "user", home: ${JSON.stringify(base)}`
      : 'scope: "project"'

  if (kind === 'removal' || partialCleanup) {
    success(cwd, 'skill', 'add', './review-check', '--host', host, ...scope)
  }

  if (kind === 'removal') {
    const hooks = {
      default: 'afterJournal',
      cleanup: 'afterRemove',
      afterWrite: 'afterWrite',
      unstarted: 'afterStaging',
    }

    const hook = hooks[phase]

    interrupt(
      cwd,
      `removeSkill(process.cwd(), "review-check", { ${options} }, { ${hook}: () => process.exit(75) })`,
      base,
    )
  } else {
    const hooks = {
      default: nested
        ? 'afterStagedFile: (file) => { if (file.endsWith("a.txt")) process.exit(75) }'
        : 'afterStagedFile: () => process.exit(75)',
      cleanup: 'exchange: () => false, afterRemove: () => process.exit(75)',
      unstarted: 'afterStaging: () => process.exit(75)',
      afterWrite: '',
    }

    if (partialCleanup) {
      writeFileSync(
        join(source, 'SKILL.md'),
        skillsSupport.instructions + '\nUpdated.\n',
      )
    }

    interrupt(
      cwd,
      `installSkillLines(process.cwd(), "./review-check", { ${options}, hosts: ["${host}"] }, undefined, { ${hooks[phase]} })`,
      base,
    )
  }

  const records = join(
    base,
    kind === 'removal' ? '.atlas/skill-removals' : '.atlas/skill-transactions',
  )

  const [record] = readdirSync(records)

  if (record === undefined)
    throw new Error('Expected an interrupted skill journal.')

  const journal = join(records, record)
  const before = readFileSync(journal, 'utf8')
  const { staging } = JSON.parse(before)
  const stage = join(base, staging)
  const hostDirectory = host === 'claude' ? '.claude' : '.agents'
  const destination = join(base, hostDirectory, 'skills/review-check')
  const message = `Unexpected or modified content in skill transaction ${shownPath(journal)}. Atlas keeps the journal. Inspect ${shownPath(stage)} and ${shownPath(destination)} for manual recovery.`

  return {
    cwd,
    base,
    host,
    scope,
    kind,
    records,
    journal,
    before,
    stage,
    message,
  }
}

export function expectRecoveryStop(
  recovery: InterruptedRecovery,
  message: string,
): void {
  const { cwd, host, scope, kind, journal, before } = recovery

  const commands = [
    ['sync'],
    ['sync', '--dry-run'],
    ['doctor'],
    ['skill', 'add', './review-check', '--host', host],
    ['skill', 'remove', 'review-check'],
  ]

  for (const args of commands) {
    const result = run(cwd, ...args, ...scope)
    const doctor = args[0] === 'doctor'
    const output = doctor ? result.stdout : result.stderr

    expect(result.code).toBe(1)

    expect(output).toContain(
      doctor ? `Recorded skill ${kind} stops atlas sync. ${message}` : message,
    )

    expect(output).not.toMatch(/(?:ENOTDIR|ELOOP|EACCES|EPERM):/)
    expect(readFileSync(journal, 'utf8')).toBe(before)
  }
}

export function unreadableStagingMessage(
  path: string,
  kind: RecoveryKind = 'install',
  flags = '',
): string {
  return `Atlas cannot read the staging folder ${shownPath(path)} from an interrupted ${kind}. That folder may hold the skill copy from before the ${kind}. Atlas keeps the journal and stops on every rerun. Give Atlas access to every folder along that path. Then run atlas sync${flags}.`
}

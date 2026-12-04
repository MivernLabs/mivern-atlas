import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { takeLock } from '../../../src/files/index.ts'
import { diagnosticRow, skillsSupport } from '../../support/index.ts'
import { failedRows, namedSkill, syncFailure } from './helpers.ts'

const { run, success } = skillsSupport

export const writeLock = '.atlas/.write-lock'

export function install(cwd: string, name: string, flags: string[] = []) {
  namedSkill(cwd, name)
  success(cwd, 'skill', 'add', `./${name}`, '--host', 'codex', ...flags)
}

export function editSection(path: string) {
  const original = readFileSync(path, 'utf8')

  writeFileSync(
    path,
    original.replace('<!-- atlas:end -->', 'Local edit\n<!-- atlas:end -->'),
  )
}

export function badRoute(root: string, name: string, route: string) {
  const path = join(root, '.atlas/skill-installs.json')
  const records = JSON.parse(readFileSync(path, 'utf8'))
  records.skills[name][0].requested = route
  writeFileSync(path, JSON.stringify(records))
}

export function holdWriteLock(root: string) {
  return takeLock(join(root, writeLock), () => new Error('held'))
}

// Lines for what sync repairs or ignores keep failing with their advice.
const repair =
  /Generated guidance is missing or stale|Lock is missing or stale|Add @AGENTS\.md/

// Sync's first failure is the only other failed doctor row. It names file
// and holds sync's message.
export function expectFirstStop(
  cwd: string,
  file: string,
  flags: string[] = [],
) {
  const sync = run(cwd, 'sync', ...flags)
  const doctor = run(cwd, 'doctor', ...flags)
  const message = syncFailure(sync)
  const stops = failedRows(doctor.stdout).filter((row) => !repair.test(row))

  expect([sync.code, doctor.code]).toEqual([1, 1])
  expect(stops).toEqual([expect.stringContaining(message)])
  expect(doctor.stdout).toMatch(diagnosticRow('fail', file))

  return doctor.stdout
}

export function deferred(file: string, earlier: string) {
  return diagnosticRow(
    'warn',
    file,
    `atlas sync stops at ${earlier} first. After you fix it, atlas sync stops here.`,
  )
}

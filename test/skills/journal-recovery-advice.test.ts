import { cpSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import {
  folderDeleteCommand,
  homesSupport,
  shellArgument,
  shownPath,
  skillsSupport,
} from '../support/index.ts'
import { interruptedRecovery } from '../support/staging-recovery.ts'

const { test } = homesSupport
const { run } = skillsSupport

test('doctor gives the removal preview advice for a copied replacement', () => {
  const { cwd } = interruptedRecovery({
    kind: 'removal',
    layout: 'project',
    phase: 'afterWrite',
  })

  const copy = join(cwd, '.agents', 'skills', 'review-check')
  const saved = join(cwd, 'original-copy')
  const marker = join(copy, '.atlas-skill.json')
  const originalMarker = readFileSync(marker, 'utf8')
  renameSync(copy, saved)
  cpSync(saved, copy, { recursive: true })

  const doctor = run(cwd, 'doctor')
  const preview = run(cwd, 'sync', '--dry-run')
  const sync = run(cwd, 'sync')
  const reason = 'because it changed after the removal was interrupted.'
  const keep = `Would keep skill copy at ${shownPath(copy)} from an interrupted removal ${reason}`
  const command = folderDeleteCommand(copy)

  expect(preview.code).toBe(0)
  expect(preview.stderr).toContain(keep)
  expect(preview.stderr).toContain(command)
  expect(sync.code).toBe(0)
  expect(sync.stderr).toContain(keep.replace('Would keep', 'Kept'))
  expect(sync.stderr).toContain(command)
  expect(readFileSync(marker, 'utf8')).toBe(originalMarker)
  expect(doctor.code).toBe(0)
  expect(doctor.stdout).toContain(keep)
  expect(doctor.stdout).toContain(command)
  expect(doctor.stdout).not.toContain('to finish its recorded removal')
})

test('doctor gives the install recovery preview before cleanup starts', () => {
  const { cwd, stage, scope, before } = interruptedRecovery({
    layout: 'project',
  })

  expect(JSON.parse(before).cleaning).toBeUndefined()

  const preview = run(cwd, 'sync', '--dry-run', ...scope)
  const doctor = run(cwd, 'doctor', ...scope)
  const clean = `Would clean recorded skill staging at ${shownPath(stage)}.`

  expect(preview.code).toBe(0)
  expect(preview.stdout).toContain(clean)
  expect(doctor.stdout).toContain(clean)
  expect(doctor.code).toBe(0)
  expect(doctor.stdout).toContain('atlas sync changes no skill while')
})

test.each(['install', 'removal'] as const)(
  '%s recovery names unexpected or modified staging entries and repeats the scope',
  (kind) => {
    const recovery = interruptedRecovery({
      kind,
      nested: true,
      phase: kind === 'removal' ? 'cleanup' : 'default',
    })

    const { cwd, scope, host, base, stage, journal, before } = recovery
    const folder = join(stage, kind === 'install' ? 'staged' : 'previous')
    const unexpected = join(folder, '.DS_Store')
    writeFileSync(unexpected, 'Keep me.\n')

    const second =
      kind === 'removal' ? join(folder, 'SKILL.md') : join(folder, 'extra.txt')

    writeFileSync(second, 'Keep me too.\n')
    const outer = join(stage, 'outer.txt')
    writeFileSync(outer, 'Keep this as well.\n')

    const omitted = join(folder, 'z-last.txt')
    writeFileSync(omitted, 'Keep this too.\n')

    for (const args of [
      ['sync'],
      ['sync', '--dry-run'],
      ['doctor'],
      ['skill', 'add', './review-check', '--host', host],
      ['skill', 'remove', 'review-check'],
    ]) {
      const result = run(cwd, ...args, ...scope)
      const output = args[0] === 'doctor' ? result.stdout : result.stderr

      expect(result.code).toBe(1)

      expect(output).toContain(
        'Unexpected or modified content in skill transaction',
      )

      expect(output).toContain(shownPath(unexpected))
      expect(output).toContain(shownPath(second))
      expect(output).toContain(shownPath(outer))
      expect(output).toContain(' and 1 more. Atlas keeps the journal.')
      expect(output).not.toContain(shownPath(omitted))

      expect(output).toContain(
        `Then run atlas sync --scope user --home ${shellArgument(base)}.`,
      )

      expect(readFileSync(journal, 'utf8')).toBe(before)
    }
  },
)

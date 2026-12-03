import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { takeLock } from '../../src/files/index.ts'
import { createProject } from '../../src/project/index.ts'
import {
  manifestLocation,
  snapshotPickerManifest,
} from '../../src/project/manifest-file.ts'
import { terminalSymbols } from '../../src/terminal/index.ts'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture, homeFixture, localSkill, run } = skillsSupport
const { fail } = terminalSymbols()

test('skill add names the held personal skill write lock', () => {
  const home = homeFixture()
  const cwd = fixture()
  const lock = join(home, '.atlas', '.skill-write-lock')
  mkdirSync(join(home, '.atlas'))
  localSkill(cwd)
  const held = takeLock(lock, () => new Error('Fixture lock already held.'))

  try {
    const result = run(
      cwd,
      'skill',
      'add',
      './review-check',
      '--host',
      'codex',
      '--scope',
      'user',
      '--home',
      home,
    )

    expect(result.code).toBe(1)

    expect(result.stderr).toBe(
      `${fail} Atlas has a skill write lock. If the install was interrupted, confirm no Atlas process is writing before removing ~/.atlas/.skill-write-lock.\n`,
    )
  } finally {
    held.release()
  }
})

test('skill add from home names the personal manifest for an unknown source', () => {
  const home = homeFixture()
  const flags = ['--scope', 'user', '--home', home]
  expect(run(home, 'init', ...flags).code).toBe(0)

  const result = run(
    home,
    'skill',
    'add',
    'team/notes',
    '--host',
    'codex',
    ...flags,
  )

  expect(result.code).toBe(1)

  expect(result.stderr).toBe(
    `${fail} Configure the source for "team/notes" in ~/.atlas/atlas.json.\n`,
  )
})

test('a picker names the personal manifest that changed', () => {
  const home = homeFixture()
  const context = createProject(fixture(), 'user', home)
  mkdirSync(context.directory)
  writeFileSync(context.manifest, '{"schema":2,"packs":{}}')
  const location = manifestLocation(context)

  const { assertManifestUnchanged } = snapshotPickerManifest(
    context,
    location,
    'atlas update -i',
  )

  writeFileSync(context.manifest, '{"schema":2,"packs":{"core":"1.0.0"}}')

  expect(assertManifestUnchanged).toThrow(
    new Error(
      '~/.atlas/atlas.json changed while the picker was open. Run atlas update -i again.',
    ),
  )
})

test('sync names the personal lock for a pack checksum mismatch', () => {
  const cwd = fixture()
  const home = homeFixture()
  const flags = ['--scope', 'user', '--home', home]
  expect(run(cwd, 'init', ...flags).code).toBe(0)
  expect(run(cwd, 'add', 'core@1.0.0', ...flags).code).toBe(0)
  const path = join(home, '.atlas', 'atlas.lock.json')
  const lock = JSON.parse(readFileSync(path, 'utf8'))
  lock.packs.core.sha256 = '0'.repeat(64)
  writeFileSync(path, JSON.stringify(lock))

  const result = run(cwd, 'sync', ...flags)

  expect(result.code).toBe(1)

  expect(result.stderr).toBe(
    `${fail} Checksum for core@1.0.0 differs from ~/.atlas/atlas.lock.json. Restore the locked content.\n`,
  )
})

test('skill add names both project manifests when both exist', () => {
  const cwd = fixture()
  mkdirSync(join(cwd, '.atlas'))
  writeFileSync(join(cwd, 'atlas.json'), '{}')
  writeFileSync(join(cwd, '.atlas', 'atlas.json'), '{}')

  const result = run(cwd, 'skill', 'add', 'core', '--host', 'codex')

  expect(result.code).toBe(1)

  expect(result.stderr).toBe(
    `${fail} Both atlas.json and .atlas/atlas.json exist. Reconcile the files before selecting a skill.\n`,
  )
})

import { chmodSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { createFile, replaceFile, stageFile } from '../../src/files/index.ts'
import { guidanceSupport, homesSupport } from '../support/index.ts'

const { fixture, homeFixture, runner } = guidanceSupport
// Windows has a read-only attribute and does not apply a POSIX umask.
const test = homesSupport.test.skipIf(process.platform === 'win32')

function mode(path: string) {
  return statSync(path).mode & 0o7777
}

function withoutLinks() {
  throw Object.assign(new Error('Hard link unavailable'), { code: 'ENOTSUP' })
}

test('add preserves the mode of an existing guide under umask 077', () => {
  const cwd = fixture()
  const home = homeFixture()
  const run = runner(cwd, { HOME: home, USERPROFILE: home })
  expect(run('init').code).toBe(0)
  const path = join(cwd, 'AGENTS.md')
  const before = readFileSync(path)
  chmodSync(path, 0o644)

  const previousMask = process.umask(0o077)

  try {
    const added = run('add', 'react')
    expect(added.stderr).toBe('')
    expect(added.code).toBe(0)
  } finally {
    process.umask(previousMask)
  }

  expect(readFileSync(path).equals(before)).toBe(false)
  expect(mode(path)).toBe(0o644)
})

test('replaceFile preserves the original mode without a rollback copy', () => {
  const path = join(fixture(), 'AGENTS.md')
  writeFileSync(path, '# Original\n')
  chmodSync(path, 0o755)

  const previousMask = process.umask(0o077)

  try {
    replaceFile(path, '# Revised\n')
  } finally {
    process.umask(previousMask)
  }

  expect(readFileSync(path, 'utf8')).toBe('# Revised\n')
  expect(mode(path)).toBe(0o755)
})

test('a replacement and its fallback restore keep the guide mode', () => {
  const path = join(fixture(), 'AGENTS.md')
  writeFileSync(path, '# Original\n')
  const before = readFileSync(path)
  chmodSync(path, 0o644)

  const previousMask = process.umask(0o077)

  try {
    const staged = stageFile(path, 'replace', before, { link: withoutLinks })

    try {
      staged.write('# Revised\n')
      expect(staged.publish()).toBe(true)
      const publishedMode = mode(path)
      expect(staged.restore()).toBe(true)
      expect(publishedMode).toBe(0o644)
    } finally {
      staged.discard()
    }
  } finally {
    process.umask(previousMask)
  }

  expect(readFileSync(path)).toEqual(before)
  expect(mode(path)).toBe(0o644)
})

test('new guides still use umask 077 even when hard links are unavailable', () => {
  const cwd = fixture()
  const replaced = join(cwd, 'AGENTS.md')
  const linked = join(cwd, 'first.md')
  const fallback = join(cwd, 'CLAUDE.md')
  const previousMask = process.umask(0o077)

  try {
    replaceFile(replaced, '# Guide\n')
    expect(createFile(linked, '# Guide\n')).toBe(true)
    expect(createFile(fallback, '@AGENTS.md\n', withoutLinks)).toBe(true)
  } finally {
    process.umask(previousMask)
  }

  expect(mode(replaced)).toBe(0o600)
  expect(mode(linked)).toBe(0o600)
  expect(mode(fallback)).toBe(0o600)
})

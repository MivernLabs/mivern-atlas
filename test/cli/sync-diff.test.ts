import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { textDiff } from '../../src/cli/commands/sync-diff.ts'
import { homesSupport, skillsSupport } from '../support/index.ts'
import { put } from '../support/sync-check.ts'

const { test } = homesSupport
const { fixture, success } = skillsSupport

test.each([
  ['LF', '\n'],
  ['CRLF', '\r\n'],
] as const)(
  'sync --diff-text gives two file-relative zero-context hunks for %s guidance',
  (_, newline) => {
    const cwd = fixture()

    const authored =
      Array.from({ length: 30 }, (_, i) => `User prose ${i + 1}.`).join('\n') +
      '\n\n'

    const rule =
      Array.from({ length: 30 }, (_, i) => `Existing rule ${i + 1}.`).join(
        '\n',
      ) + '\n'

    const inserted = [
      'Added rule A.',
      'Added rule B.',
      'Added rule C.',
      'Added rule D.',
    ]

    success(cwd, 'init')
    put(cwd, '.atlas/rules/change.md', rule)
    success(cwd, 'sync')

    const managed = readFileSync(join(cwd, 'AGENTS.md'), 'utf8')
    put(cwd, 'AGENTS.md', (authored + managed).replaceAll('\n', newline))
    put(cwd, '.atlas/rules/change.md', rule + inserted.join('\n') + '\n')

    const { stdout } = success(cwd, 'sync', '--diff', '--diff-text')
    const lastRule = 32 + managed.split('\n').indexOf('Existing rule 30.')

    expect(stdout.match(/^@@ .* @@$/gm)).toEqual([
      '@@ -32,1 +32,1 @@',
      `@@ -${lastRule},0 +${lastRule + 1},4 @@`,
    ])

    expect(
      stdout.split('\n').filter((line) => line.startsWith('+Added rule ')),
    ).toEqual(inserted.map((line) => '+' + line))

    expect(stdout).not.toContain('Existing rule')
    expect(stdout).not.toContain('User prose')
    expect(stdout).not.toContain('\\u000d')
  },
)

test('text diffs escape carriage returns within a line and at an unterminated end', () => {
  const patch = textDiff('example.txt', {
    path: 'example.txt',
    action: 'create',
    content: { before: undefined, after: 'first\rpart\r\nsecond\r' },
  })

  expect(patch).toContain(
    '+first\\u000dpart\n+second\\u000d\n\\ No newline at end of file',
  )
})

test.each([
  ['with', '\n'],
  ['without', ''],
] as const)(
  'sync --diff-text numbers appended ignore entries after authored lines %s a final newline',
  (_, ending) => {
    const cwd = fixture()
    success(cwd, 'init')
    put(cwd, '.atlas/.gitignore', 'custom-one\ncustom-two' + ending)

    const { stdout } = success(cwd, 'sync', '--diff', '--diff-text')
    expect(stdout).toMatch(/@@ -2,0 \+3,\d+ @@/)
    expect(stdout).not.toContain('custom-one')
    expect(stdout).not.toContain('custom-two')
  },
)

test.each([
  ['with', '\n'],
  ['without', ''],
] as const)(
  'sync --diff-text includes the guidance separator after prose %s a final newline',
  (_, ending) => {
    const cwd = fixture()
    success(cwd, 'init')

    const path = join(cwd, 'AGENTS.md')
    const managed = readFileSync(path, 'utf8')
    const prose = 'p1\np2\np3'
    put(cwd, 'AGENTS.md', prose + ending)

    const { stdout } = success(cwd, 'sync', '--diff', '--diff-text')
    success(cwd, 'sync')

    const written = readFileSync(path, 'utf8')
    expect(written).toBe(prose + '\n\n' + managed)

    const inserted = written.slice((prose + '\n').length).split('\n')
    inserted.pop()

    expect(stdout.match(/^@@ .* @@$/gm)).toEqual([
      `@@ -3,0 +4,${inserted.length} @@`,
    ])

    expect(
      stdout
        .split('\n')
        .filter((line) => line.startsWith('+') && !line.startsWith('+++ ')),
    ).toEqual(inserted.map((line) => '+' + line))
  },
)

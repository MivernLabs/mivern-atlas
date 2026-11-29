import { join } from 'node:path'
import { writeFileSync, readFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { expect } from 'bun:test'
import {
  diagnosticRow,
  guidanceSupport,
  homesSupport,
} from '../support/index.ts'

const { fixture, runner, projectGenerated, emptyProfile, userSection } =
  guidanceSupport

const { test } = homesSupport

test('appends guidance and replaces only the managed bytes', () => {
  const cwd = fixture()
  const run = runner(cwd)
  const target = join(cwd, 'AGENTS.md')
  const prefix = Buffer.from([0x23, 0x20, 0xff, 0x0d, 0x0a])
  const suffix = Buffer.from('\r\n\r\n# Contribute café\r\n')
  writeFileSync(target, prefix)
  expect(run('init').code).toBe(0)
  const section = readFileSync(target).subarray(prefix.length + 2)
  expect(section.toString()).toStartWith('<!-- atlas:begin sha256=')

  expect(readFileSync(target).subarray(0, prefix.length + 2)).toEqual(
    Buffer.concat([prefix, Buffer.from('\r\n')]),
  )

  writeFileSync(
    target,
    Buffer.concat([readFileSync(target).subarray(0, -1), suffix]),
  )

  expect(run('add', 'react').code).toBe(0)
  const replaced = readFileSync(target)
  expect(replaced.subarray(0, prefix.length)).toEqual(prefix)
  expect(replaced.subarray(-suffix.length)).toEqual(suffix)
  expect(replaced.toString()).toContain('<!-- pack: react@1.0.0 -->')
  expect(run('sync').stdout).toContain('up to date')
  expect(readFileSync(target)).toEqual(replaced)
})

test('refuses duplicate or unbalanced markers without altering the file', () => {
  const cwd = fixture()
  const run = runner(cwd)
  expect(run('init').code).toBe(0)
  const target = join(cwd, 'AGENTS.md')
  const generated = readFileSync(target, 'utf8')

  for (const malformed of [
    generated + generated,
    generated.replace('<!-- atlas:end -->', ''),
    '<!-- atlas:end -->\n' + generated,
  ]) {
    writeFileSync(target, malformed)

    expect(run('sync').stderr).toContain(
      'Duplicate or unbalanced Atlas section markers',
    )

    const doctor = run('doctor', '--json')
    expect(doctor.code).toBe(1)

    expect(
      JSON.parse(doctor.stdout).filter(
        (item: { file: string; level: string }) =>
          item.file === 'AGENTS.md' && item.level === 'fail',
      ),
    ).toHaveLength(1)

    expect(readFileSync(target, 'utf8')).toBe(malformed)
  }
})

test('migrates a verified legacy file and warns about its authored link', () => {
  const cwd = fixture()
  const run = runner(cwd)
  expect(run('init').code).toBe(0)
  const target = join(cwd, 'AGENTS.md')
  const legacy = join(cwd, '.atlas', 'AGENTS.md')
  const authored = '# Existing\n\n[Atlas](.atlas/AGENTS.md)\n'
  writeFileSync(target, authored)
  writeFileSync(legacy, '# Local edits\n')
  expect(run('sync').stderr).toContain('has local edits or is unmanaged')
  expect(readFileSync(target, 'utf8')).toBe(authored)
  const body = '# Atlas guidance\n'
  const hash = createHash('sha256').update(body).digest('hex')
  writeFileSync(legacy, `<!-- atlas-generated: sha256=${hash} -->\n${body}`)
  expect(run('sync', '--dry-run').stdout).toContain('Would move guidance')
  expect(existsSync(legacy)).toBe(true)

  expect(run('sync').stdout).toContain(
    'Guidance moved from .atlas/AGENTS.md into AGENTS.md.',
  )

  expect(existsSync(legacy)).toBe(false)

  expect(readFileSync(target, 'utf8')).toStartWith(
    authored + '\n<!-- atlas:begin',
  )

  const doctor = run('doctor')
  expect(doctor.code).toBe(0)

  expect(doctor.stdout).toMatch(
    diagnosticRow('warn', 'AGENTS.md', 'Remove the old link'),
  )
})

// Digests computed externally with shasum -a 256 over the respective LF-terminated body.
const projectSection = `<!-- atlas:begin sha256=4c1f69b43dfbb272ff69429a13fce2c24b7ed8498892eb292526f3f2d23e427c -->
${projectGenerated}
Rules from .atlas/rules take precedence over any pack rule they contradict.
Order: project rules, then pack rules.
<!-- atlas:end -->
`

test('a verified fixed managed section accepts an offset-zero BOM and preserves CRLF on replacement', () => {
  const cwd = fixture()
  emptyProfile(cwd)
  writeFileSync(join(cwd, 'CLAUDE.md'), '@AGENTS.md\n')
  const target = join(cwd, 'AGENTS.md')

  const body =
    '\uFEFF' + userSection.replaceAll('\n', '\r\n') + '\r\n# Authored café\r\n'

  writeFileSync(target, body)
  const run = runner(cwd)
  expect(run('sync').code).toBe(0)

  expect(readFileSync(target, 'utf8')).toBe(
    '\uFEFF' +
      projectSection.replaceAll('\n', '\r\n') +
      '\r\n# Authored café\r\n',
  )

  expect(run('doctor').code).toBe(0)
})

test('migration removes an exact old router prefix and keeps the managed section', () => {
  const cwd = fixture()
  emptyProfile(cwd)

  writeFileSync(
    join(cwd, '.atlas/AGENTS.md'),
    '<!-- atlas-generated: sha256=ef58bf8aa06219558266480cacc1655b34d23e96cc4e71f18d6d2979336bce6f -->\n# Atlas guidance\n',
  )

  const target = join(cwd, 'AGENTS.md')

  writeFileSync(
    target,
    '# Project instructions\n\nRead [Atlas guidance](.atlas/AGENTS.md) for the selected packs.\n' +
      projectSection,
  )

  const run = runner(cwd)
  expect(run('sync').code).toBe(0)
  expect(readFileSync(target, 'utf8')).toBe(projectSection)
  expect(existsSync(join(cwd, '.atlas/AGENTS.md'))).toBe(false)
})

test("uses the first line ending when appending and the section's ending when replacing", () => {
  const cwd = fixture()
  emptyProfile(cwd)
  const path = join(cwd, 'AGENTS.md')
  const run = runner(cwd)
  const prefix = '# Authored\nMixed ending\r\n\r\n'
  writeFileSync(path, prefix)
  expect(run('sync').code).toBe(0)
  expect(readFileSync(path, 'utf8')).toBe(prefix + projectSection)
  const suffix = '\n# Keep this LF suffix\n'

  writeFileSync(
    path,
    prefix + userSection.trimEnd().replaceAll('\n', '\r\n') + suffix,
  )

  expect(run('sync').code).toBe(0)

  expect(readFileSync(path, 'utf8')).toBe(
    prefix + projectSection.trimEnd().replaceAll('\n', '\r\n') + suffix,
  )
})

test('compares the old router after removing a BOM and normalizing CRLF', () => {
  const cwd = fixture()
  emptyProfile(cwd)
  const old = join(cwd, '.atlas/AGENTS.md')

  writeFileSync(
    old,
    '<!-- atlas-generated: sha256=ef58bf8aa06219558266480cacc1655b34d23e96cc4e71f18d6d2979336bce6f -->\n# Atlas guidance\n',
  )

  const target = join(cwd, 'AGENTS.md')

  const router =
    '# Project instructions\r\n\r\nRead [Atlas guidance](.atlas/AGENTS.md) for the selected packs.\r\n'

  writeFileSync(target, '\uFEFF' + router)
  expect(runner(cwd)('sync').code).toBe(0)

  expect(readFileSync(target, 'utf8')).toBe(
    '\uFEFF' + projectSection.replaceAll('\n', '\r\n'),
  )

  expect(existsSync(old)).toBe(false)
})

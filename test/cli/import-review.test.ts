import { mkdirSync, readdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { cliSupport } from '../support/index.ts'
import { put, read, setup } from './import-fixture.ts'

afterEach(cliSupport.removeFixtures)

test.skipIf(process.platform === 'win32')(
  'imports a file reached by three personal host paths once and reports its aliases',
  () => {
    const { home, run } = setup()
    const rules = 'Use shared fixtures.\n'
    put(home, '.codex/AGENTS.md', rules)
    mkdirSync(join(home, '.claude'))
    mkdirSync(join(home, '.config/opencode'), { recursive: true })
    symlinkSync('../.codex/AGENTS.md', join(home, '.claude/CLAUDE.md'))

    symlinkSync(
      '../../.codex/AGENTS.md',
      join(home, '.config/opencode/AGENTS.md'),
    )

    const scope = ['--scope', 'user', '--home', home]
    const preview = run(...scope, '--dry-run')
    expect(preview.code).toBe(0)

    expect(preview.stdout).toContain(
      'Would create ~/.atlas/rules/imported-codex.md from ~/.codex/AGENTS.md (line 1).',
    )

    expect(preview.stdout).toContain(
      'Also reached through ~/.claude/CLAUDE.md, ~/.config/opencode/AGENTS.md.',
    )

    const json = run(...scope, '--json')
    expect(json.code).toBe(0)

    expect(JSON.parse(json.stdout)).toEqual({
      dryRun: true,
      files: [
        {
          source: '~/.codex/AGENTS.md',
          aliases: ['~/.claude/CLAUDE.md', '~/.config/opencode/AGENTS.md'],
          destination: '~/.atlas/rules/imported-codex.md',
          lines: [{ start: 1, end: 1 }],
        },
      ],
      warnings: [],
    })

    const applied = run(...scope, '--apply')
    expect(applied.code).toBe(0)

    expect(applied.stdout).toContain(
      'Created ~/.atlas/rules/imported-codex.md from ~/.codex/AGENTS.md (line 1).',
    )

    expect(applied.stdout).toContain(
      'Also reached through ~/.claude/CLAUDE.md, ~/.config/opencode/AGENTS.md.',
    )

    expect(readdirSync(join(home, '.atlas/rules'))).toEqual([
      'imported-codex.md',
    ])

    expect(read(home, '.atlas/rules/imported-codex.md')).toBe(rules)
    expect(read(home, '.claude/CLAUDE.md')).toBe(rules)
    expect(read(home, '.config/opencode/AGENTS.md')).toBe(rules)
  },
)

test.skipIf(process.platform === 'win32')(
  'cleans ANSI and C0 controls from terminal paths and keeps JSON paths exact',
  () => {
    const { cwd, run } = setup()
    const source = '.cursor/rules/a\x1b[31mred\tpath.mdc'
    put(cwd, source, 'Keep paths visible.\n')

    const preview = run('--dry-run')
    expect(preview.code).toBe(0)
    expect(preview.stdout).toContain('from .cursor/rules/ared path.mdc')
    expect(preview.stdout).not.toContain('\x1b')
    expect(preview.stdout).not.toContain('\t')
    expect(JSON.parse(run('--json').stdout).files[0].source).toBe(source)
  },
)

test('leaves the old router headings and link out of the source ranges', () => {
  const { cwd, run } = setup()

  const original =
    '# Project instructions\n\nRead [Atlas guidance](.atlas/AGENTS.md) for the selected packs.\n\nTeam rule.\n'

  put(cwd, 'AGENTS.md', original)

  const preview = run('--dry-run')
  expect(preview.code).toBe(0)

  expect(preview.stderr).toContain(
    'AGENTS.md. Atlas left out the old router link.',
  )

  expect(preview.stdout).toContain('from AGENTS.md (line 5)')

  const result = run('--apply', '--json')
  expect(result.code).toBe(0)

  expect(JSON.parse(result.stdout)).toMatchObject({
    files: [{ source: 'AGENTS.md', lines: [{ start: 5, end: 5 }] }],
    warnings: [
      { source: 'AGENTS.md', message: 'Atlas left out the old router link.' },
    ],
  })

  expect(read(cwd, '.atlas/rules/imported-agents.md')).toBe('Team rule.\n')
  expect(read(cwd, 'AGENTS.md')).toBe(original)
})

test('keeps a router example in a fenced code block', () => {
  const { cwd, run } = setup()

  const router =
    '# Project instructions\n\nRead [Atlas guidance](.atlas/AGENTS.md) for the selected packs.\n'

  const example = '\x60\x60\x60md\n' + router + '\x60\x60\x60\n'
  put(cwd, 'AGENTS.md', router + '\n' + example)

  expect(run('--apply').code).toBe(0)
  expect(read(cwd, '.atlas/rules/imported-agents.md')).toBe(example)
})

test.skipIf(process.platform === 'win32')(
  'reports project symlinks as sources',
  () => {
    const { cwd, home, run } = setup()
    put(home, 'routes.mdc', 'Outside instructions.')
    mkdirSync(join(cwd, '.cursor/rules'), { recursive: true })
    symlinkSync(join(home, 'routes.mdc'), join(cwd, '.cursor/rules/routes.mdc'))

    const result = run('--dry-run')
    expect(result.code).toBe(1)

    expect(result.stderr).toContain(
      '.cursor/rules/routes.mdc is a symlink. Atlas imports only regular files.',
    )

    expect(result.stderr).toContain(
      'Import the file the link points to, or replace the link, then preview again.',
    )

    expect(result.stderr).not.toContain('Project destination')
  },
)

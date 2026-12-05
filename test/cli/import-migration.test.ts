import { existsSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { cliSupport } from '../support/index.ts'
import { setup, put, read } from './import-fixture.ts'

afterEach(cliSupport.removeFixtures)

test.each(['**/*.ts', '*.ts, *.tsx', '[*.ts, *.tsx]'])(
  'imports Cursor rules with unquoted globs %s',
  (glob) => {
    const { cwd, run } = setup()
    const source = '.cursor/rules/api.mdc'
    const text = `---\nglobs: ${glob}\n---\nUse named routes.\n`
    put(cwd, source, text)

    const result = run('--apply', '--json')
    expect(result.code).toBe(0)

    expect(JSON.parse(result.stdout)).toMatchObject({
      files: [{ source, lines: [{ start: 4, end: 4 }] }],
      warnings: [
        {
          source,
          message: expect.stringContaining(
            'Atlas could not read Cursor metadata.',
          ),
        },
      ],
    })

    expect(read(cwd, source)).toBe(text)

    expect(read(cwd, '.atlas/rules/imported-cursor-api.md')).toBe(
      'Use named routes.\n',
    )
  },
)

test('imports uppercase Cursor extensions and accepts spaced CRLF delimiters', () => {
  const { cwd, run } = setup()

  put(
    cwd,
    '.cursor/rules/API.MDC',
    '--- \t\r\nglobs: app/*.ts\r\n---\t \r\nUse typed routes.',
  )

  const result = run('--apply')
  expect(result.code).toBe(0)
  expect(result.stdout).toContain('API.MDC (line 4)')

  expect(result.stderr).toContain(
    'Atlas keeps the Cursor metadata in the source file.',
  )

  expect(read(cwd, '.atlas/rules/imported-cursor-api.md')).toBe(
    'Use typed routes.\n',
  )
})

test.each(['app/*.ts', '**/*.ts'])(
  'omits warnings for metadata-only Cursor files with %s',
  (glob) => {
    const { cwd, run } = setup()
    put(cwd, '.cursor/rules/empty.mdc', `---\nglobs: ${glob}\n---\n\n`)

    expect(run('--apply')).toEqual({
      code: 0,
      stdout: 'No authored instructions found.\n',
      stderr: '',
    })

    expect(JSON.parse(run('--json').stdout)).toEqual({
      dryRun: true,
      files: [],
      warnings: [],
    })

    expect(existsSync(join(cwd, '.atlas'))).toBe(false)
  },
)

test.skipIf(process.platform === 'win32')(
  'imports through in-home links and skips the project Claude bridge',
  () => {
    const { cwd, home, run } = setup()
    put(home, 'dotfiles/CLAUDE.md', 'Use the personal fixtures.')
    symlinkSync('dotfiles', join(home, '.claude'), 'dir')

    expect(run('--scope', 'user', '--home', home, '--apply').code).toBe(0)

    expect(read(home, '.atlas/rules/imported-claude.md')).toBe(
      'Use the personal fixtures.\n',
    )

    expect(read(home, 'dotfiles/CLAUDE.md')).toBe('Use the personal fixtures.')

    put(cwd, 'AGENTS.md', 'Use the project fixtures.')
    symlinkSync('AGENTS.md', join(cwd, 'CLAUDE.md'))

    expect(run('--apply').code).toBe(0)

    expect(read(cwd, '.atlas/rules/imported-agents.md')).toBe(
      'Use the project fixtures.\n',
    )

    expect(existsSync(join(cwd, '.atlas/rules/imported-claude.md'))).toBe(false)
  },
)

test.skipIf(process.platform === 'win32')(
  'refuses personal routes through links outside the selected home',
  () => {
    const { cwd, home, run } = setup()
    put(cwd, 'CLAUDE.md', 'Outside home.')
    symlinkSync(cwd, join(home, '.claude'), 'dir')

    const result = run('--scope', 'user', '--home', home, '--apply')
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('outside the home')
    expect(existsSync(join(home, '.atlas'))).toBe(false)
  },
)

test('uses Codex overrides and configured host homes', () => {
  const standard = setup()
  put(standard.home, '.codex/AGENTS.md', 'Default Codex.')
  put(standard.home, '.codex/AGENTS.override.md', 'Override in default home.')

  expect(standard.run('--scope', 'user', '--apply').code).toBe(0)

  expect(read(standard.home, '.atlas/rules/imported-codex.md')).toBe(
    'Override in default home.\n',
  )

  const { home, run } = setup({
    CODEX_HOME: 'custom-codex',
    COPILOT_HOME: 'custom-copilot',
  })

  put(home, '.codex/AGENTS.override.md', 'Unused override.')
  put(home, 'custom-codex/AGENTS.md', 'Unused fallback.')
  put(home, 'custom-codex/AGENTS.override.md', 'Custom Codex.')
  put(home, 'custom-copilot/copilot-instructions.md', 'Custom Copilot.')

  expect(run('--scope', 'user', '--home', home, '--apply').code).toBe(0)
  expect(read(home, '.atlas/rules/imported-codex.md')).toBe('Custom Codex.\n')

  expect(read(home, '.atlas/rules/imported-copilot.md')).toBe(
    'Custom Copilot.\n',
  )
})

test('accepts a host home outside the ambient home and ignores it with --home', () => {
  const codex = cliSupport.fixture()
  const { home, run } = setup({ CODEX_HOME: codex })
  put(codex, 'AGENTS.md', 'Ambient override.')
  put(home, '.codex/AGENTS.md', 'Selected home.')

  const ambient = run('--scope', 'user', '--json')
  const selected = run('--scope', 'user', '--home', home, '--json')

  expect(ambient.code).toBe(0)

  expect(JSON.parse(ambient.stdout)).toMatchObject({
    files: [{ source: join(codex, 'AGENTS.md').replaceAll('\\', '/') }],
  })

  expect(selected.code).toBe(0)

  expect(JSON.parse(selected.stdout)).toMatchObject({
    files: [{ source: '~/.codex/AGENTS.md' }],
  })
})

test.each([
  ['.atlas/rules', []],
  ['.atlas/scopes', ['--path', 'app']],
  ['.claude', []],
  ['.cursor', []],
  ['.cursor/rules', []],
] as const)(
  'names %s when a regular file blocks the directory',
  (file, args) => {
    const { cwd, run } = setup()

    put(
      cwd,
      'atlas.json',
      '{"schema":2,"packs":{},"scopes":{"app":{"packs":{}}}}',
    )

    put(cwd, 'app/AGENTS.md', 'App rule.')
    put(cwd, 'AGENTS.md', 'Root rule.')
    put(cwd, file, 'Existing file.')

    const result = run('--apply', ...args)
    expect(result.code).toBe(1)
    expect(result.stderr).toContain(`Expected a directory at ${file}.`)
    expect(result.stderr).not.toContain('Report this error')
    expect(read(cwd, file)).toBe('Existing file.')
  },
)

test.skipIf(process.platform === 'win32')(
  'refuses symlinked Cursor subfolders',
  () => {
    const { cwd, home, run } = setup()
    put(home, 'API.MDC', 'Outside project.')
    put(cwd, '.cursor/rules/.keep', '')
    symlinkSync(home, join(cwd, '.cursor/rules/linked'), 'dir')

    const result = run('--apply')
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('linked is a symlink')
    expect(existsSync(join(cwd, '.atlas'))).toBe(false)
  },
)

test('sync renders the imported rules once after the reported cleanup', () => {
  const { cwd, atlas, run } = setup()
  const cursor = '.cursor/rules/api.mdc'

  const rules = {
    'AGENTS.md': 'Use migration fixtures.',
    'CLAUDE.md': '\nUse migration snapshots.\n\n@AGENTS.md\n',
    [cursor]: '---\nglobs: **/*.ts\n---\nUse migration routes.',
    '.github/copilot-instructions.md': 'Use migration checks.',
  }

  for (const [source, text] of Object.entries(rules)) put(cwd, source, text)

  expect(atlas('init').code).toBe(0)

  const applied = run('--apply', '--json')
  expect(applied.code).toBe(0)

  const { files } = JSON.parse(applied.stdout) as {
    files: { source: string; lines: { start: number; end: number }[] }[]
  }

  expect(files).toHaveLength(4)

  for (const { source, lines } of files) {
    const content = read(cwd, source).split('\n')

    const kept = content.filter(
      (_, index) =>
        !lines.some(({ start, end }) => index + 1 >= start && index + 1 <= end),
    )

    put(cwd, source, kept.join('\n'))
  }

  expect(atlas('sync').code).toBe(0)
  expect(atlas('doctor').code).toBe(0)

  const rendered = read(cwd, 'AGENTS.md')

  for (const line of ['fixtures', 'snapshots', 'routes', 'checks'])
    expect(rendered.split(`Use migration ${line}.`)).toHaveLength(2)

  expect(run()).toEqual({
    code: 0,
    stdout: 'No authored instructions found.\n',
    stderr: '',
  })
})

test.skipIf(process.platform === 'win32')(
  'requires a real personal rule directory just like sync',
  () => {
    const { home, run } = setup()
    put(home, '.claude/CLAUDE.md', 'Personal rules.')
    put(home, 'dotfiles/.keep', '')
    put(home, '.atlas/.keep', '')
    symlinkSync('../dotfiles', join(home, '.atlas/rules'), 'dir')

    const result = run('--scope', 'user', '--home', home, '--apply')
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('~/.atlas/rules must be a real directory')
    expect(existsSync(join(home, 'dotfiles/imported-claude.md'))).toBe(false)
  },
)

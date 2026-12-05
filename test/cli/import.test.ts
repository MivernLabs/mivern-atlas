import {
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { childEnvironment, cliSupport } from '../support/index.ts'

const { cli, fixture, removeFixtures } = cliSupport
afterEach(removeFixtures)

function setup() {
  const cwd = fixture()
  const home = fixture()

  const run = (...args: string[]) => {
    const result = Bun.spawnSync([process.execPath, cli, 'import', ...args], {
      cwd,
      env: childEnvironment({ HOME: home, USERPROFILE: home, NO_COLOR: '1' }),
    })

    return {
      code: result.exitCode,
      stdout: result.stdout.toString(),
      stderr: result.stderr.toString(),
    }
  }

  return { cwd, home, run }
}

function put(root: string, path: string, value: string | Uint8Array): void {
  const file = join(root, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, value)
}

function read(root: string, path: string): string {
  return readFileSync(join(root, path), 'utf8')
}

test('previews and imports authored project rules with source line ranges', () => {
  const { cwd, run } = setup()

  const sources = {
    'AGENTS.md':
      '\uFEFF# Root\r\n\r\n<!-- atlas:begin sha256=edited -->\r\nGenerated rules\r\n<!-- atlas:end -->\r\n\r\nCafé\r\n',
    'CLAUDE.md': '@AGENTS.md\n\nUse fixtures.\n\n```md\n@AGENTS.md\n```\n',
    '.claude/CLAUDE.md': '@../AGENTS.md\n',
    '.github/copilot-instructions.md': 'Use Bun.\n',
    '.cursor/rules/web/routes.mdc':
      '---\ndescription: Match routes\nglobs: app/**/*.ts\nalwaysApply: false\n---\n\nUse named routes.\n',
  }

  for (const [file, text] of Object.entries(sources)) put(cwd, file, text)

  const result = run('--json')
  expect(result.code).toBe(0)
  expect(result.stderr).toBe('')

  expect(JSON.parse(result.stdout)).toEqual({
    dryRun: true,
    files: [
      {
        source: 'AGENTS.md',
        destination: '.atlas/rules/imported-agents.md',
        lines: [
          { start: 1, end: 1 },
          { start: 7, end: 7 },
        ],
      },
      {
        source: 'CLAUDE.md',
        destination: '.atlas/rules/imported-claude.md',
        lines: [{ start: 3, end: 7 }],
      },
      {
        source: '.github/copilot-instructions.md',
        destination: '.atlas/rules/imported-copilot.md',
        lines: [{ start: 1, end: 1 }],
      },
      {
        source: '.cursor/rules/web/routes.mdc',
        destination: '.atlas/rules/imported-cursor-web-routes.md',
        lines: [{ start: 7, end: 7 }],
      },
    ],
    warnings: [
      {
        source: '.cursor/rules/web/routes.mdc',
        message: expect.stringContaining('entire selected scope'),
      },
    ],
  })

  expect(existsSync(join(cwd, '.atlas'))).toBe(false)

  const preview = run('--dry-run')
  expect(preview.code).toBe(0)

  expect(preview.stdout).toContain(
    'Would create .atlas/rules/imported-agents.md from AGENTS.md (lines 1, 7).',
  )

  expect(preview.stderr).toContain('Cursor metadata stays here.')

  const apply = run('--apply', '--json', '--no-input')
  expect(apply.code).toBe(0)
  expect(apply.stderr).toBe('')

  expect(JSON.parse(apply.stdout)).toEqual({
    ...JSON.parse(result.stdout),
    dryRun: false,
  })

  expect(read(cwd, '.atlas/rules/imported-agents.md')).toBe('# Root\n\nCafé\n')

  expect(read(cwd, '.atlas/rules/imported-claude.md')).toBe(
    'Use fixtures.\n\n```md\n@AGENTS.md\n```\n',
  )

  expect(read(cwd, '.atlas/rules/imported-copilot.md')).toBe('Use Bun.\n')

  expect(read(cwd, '.atlas/rules/imported-cursor-web-routes.md')).toBe(
    'Use named routes.\n',
  )

  for (const [file, text] of Object.entries(sources))
    expect(read(cwd, file)).toBe(text)
})

test('skips generated legacy rules and current bridges', () => {
  const { cwd, run } = setup()

  put(
    cwd,
    'AGENTS.md',
    '# Project instructions\n\nRead [Atlas guidance](.atlas/AGENTS.md) for the selected packs.\n',
  )

  put(cwd, 'CLAUDE.md', '@AGENTS.md\n')

  put(
    cwd,
    '.atlas/AGENTS.md',
    '<!-- atlas-generated: sha256=old -->\nGenerated rules\n',
  )

  expect(run('--apply')).toEqual({
    code: 0,
    stdout: 'No authored instructions found.\n',
    stderr: '',
  })

  expect(existsSync(join(cwd, '.atlas/rules'))).toBe(false)

  put(cwd, '.atlas/AGENTS.md', 'Authored legacy rule\n')
  expect(run('--apply').code).toBe(0)

  expect(read(cwd, '.atlas/rules/imported-legacy-agents.md')).toBe(
    'Authored legacy rule\n',
  )

  expect(read(cwd, '.atlas/AGENTS.md')).toBe('Authored legacy rule\n')
})

test('uses the selected directory scope or home for source and destination', () => {
  const { cwd, home, run } = setup()

  put(
    cwd,
    'atlas.json',
    '{"schema":2,"packs":{},"scopes":{"app":{"packs":{}}}}',
  )

  put(cwd, 'AGENTS.md', 'Root only\n')
  put(cwd, 'app/AGENTS.md', 'App only\n')
  put(cwd, 'app/CLAUDE.md', '<!-- Atlas scope bridge -->\n@AGENTS.md\n')
  expect(run('--apply', '--path', 'app').code).toBe(0)
  expect(read(cwd, '.atlas/scopes/app/imported-agents.md')).toBe('App only\n')

  expect(existsSync(join(cwd, '.atlas/scopes/app/imported-claude.md'))).toBe(
    false,
  )

  expect(existsSync(join(cwd, '.atlas/rules'))).toBe(false)
  expect(run('--path', 'other').stderr).toContain('Unknown scope "other"')

  put(
    home,
    '.claude/CLAUDE.md',
    '<!-- atlas:begin sha256=edited -->\nGenerated rules\n<!-- atlas:end -->\nKeep messages short.\n',
  )

  put(
    home,
    '.gemini/GEMINI.md',
    '<!-- atlas:begin sha256=edited -->\n@AGENTS.md\n<!-- atlas:end -->\n',
  )

  expect(run('--apply', '--scope', 'user', '--home', home).code).toBe(0)

  expect(read(home, '.atlas/rules/imported-claude.md')).toBe(
    'Keep messages short.\n',
  )

  expect(existsSync(join(home, '.atlas/rules/imported-gemini.md'))).toBe(false)
})

test('refuses an existing rule before creating any other rule', () => {
  const { cwd, run } = setup()
  put(cwd, 'AGENTS.md', 'New rule\n')
  put(cwd, 'CLAUDE.md', 'New Claude rule\n')
  put(cwd, '.atlas/rules/imported-claude.md', 'Existing rule\n')

  for (const flag of ['--dry-run', '--apply']) {
    const result = run(flag)
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('imported-claude.md already exists')
    expect(result.stderr).toContain('Move the existing rule aside')
    expect(read(cwd, '.atlas/rules/imported-claude.md')).toBe('Existing rule\n')
    expect(existsSync(join(cwd, '.atlas/rules/imported-agents.md'))).toBe(false)
  }
})

test('refuses Cursor names that flatten to the same destination', () => {
  const { cwd, run } = setup()
  put(cwd, '.cursor/rules/web/routes.mdc', 'Nested rule\n')
  put(cwd, '.cursor/rules/web-routes.mdc', 'Flat rule\n')

  const result = run('--apply')
  expect(result.code).toBe(1)

  expect(result.stderr).toContain(
    'both map to .atlas/rules/imported-cursor-web-routes.md',
  )

  expect(existsSync(join(cwd, '.atlas'))).toBe(false)
})

test('rejects unreadable instruction text and invalid arguments', () => {
  const { cwd, run } = setup()
  put(cwd, 'AGENTS.md', 'Valid rule\n')
  put(cwd, 'CLAUDE.md', Uint8Array.of(0xc3, 0x28))

  const result = run('--apply')
  expect(result.code).toBe(1)

  expect(result.stderr).toContain(
    'Cannot read CLAUDE.md. It is not valid UTF-8.',
  )

  expect(existsSync(join(cwd, '.atlas'))).toBe(false)
  expect(run('--apply', '--dry-run').code).toBe(2)
  expect(run('--scope', 'user', '--path', 'app').code).toBe(2)
  expect(run('--path', '../app').code).toBe(2)
})

test('rejects malformed markers and Cursor YAML before applying', () => {
  const { cwd, run } = setup()
  put(cwd, 'AGENTS.md', 'Rule\n<!-- atlas:begin sha256=invalid -->\n')

  expect(run('--apply').stderr).toContain(
    'unbalanced Atlas section markers in AGENTS.md',
  )

  put(cwd, 'AGENTS.md', 'Rule\n')
  put(cwd, '.cursor/rules/broken.mdc', '---\nglobs: [\n---\nUse Bun.\n')

  expect(run('--apply').stderr).toContain(
    'Cannot read Cursor frontmatter in .cursor/rules/broken.mdc',
  )

  expect(existsSync(join(cwd, '.atlas'))).toBe(false)
})

test.skipIf(process.platform === 'win32')(
  'refuses source and destination links',
  () => {
    const { cwd, home, run } = setup()
    put(home, 'CLAUDE.md', 'Outside project\n')
    symlinkSync(join(home, 'CLAUDE.md'), join(cwd, 'CLAUDE.md'))
    expect(run('--apply').stderr).toContain('CLAUDE.md is a symlink')
    expect(existsSync(join(cwd, '.atlas'))).toBe(false)

    const destination = setup()
    put(destination.cwd, '.atlas/local.txt', '')
    symlinkSync(home, join(destination.cwd, '.atlas/rules'), 'dir')
    put(destination.cwd, 'AGENTS.md', 'Rule\n')
    expect(destination.run('--apply').stderr).toContain('rules')
    expect(existsSync(join(home, 'imported-agents.md'))).toBe(false)
  },
)

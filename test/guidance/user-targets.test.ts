import { join, dirname } from 'node:path'
import {
  mkdirSync,
  writeFileSync,
  existsSync,
  readFileSync,
  symlinkSync,
  realpathSync,
  rmSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  diagnosticRow,
  addHostBinary,
  guidanceSupport,
  homesSupport,
  shownPath,
} from '../support/index.ts'

const { fixture, homeFixture, runner, emptyProfile, userSection } =
  guidanceSupport

const { homeTest } = homesSupport

homeTest(
  'user scope detects home directories and binaries and updates only managed guidance',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const bin = join(home, 'bin')

    const run = runner(cwd, {
      PATH: bin,
      CODEX_HOME: join(cwd, '.outside-home'),
    })

    const args = ['--scope', 'user', '--home', home]
    mkdirSync(bin)
    addHostBinary(bin, 'gemini')
    addHostBinary(bin, 'cursor')

    const existing = [
      '.codex/AGENTS.md',
      '.claude/CLAUDE.md',
      '.config/opencode/AGENTS.md',
      '.gemini/AGENTS.md',
      '.gemini/GEMINI.md',
    ]

    mkdirSync(join(home, '.gemini', 'config'), { recursive: true })
    mkdirSync(join(home, '.cline'))

    for (const file of existing) {
      mkdirSync(dirname(join(home, file)), { recursive: true })
      writeFileSync(join(home, file), '# User preferences\r\n')
    }

    expect(run('init', ...args).code).toBe(0)
    expect(existsSync(join(cwd, '.atlas'))).toBe(false)
    expect(existsSync(join(cwd, '.outside-home'))).toBe(false)
    const manifestPath = join(home, '.atlas', 'atlas.json')

    expect(JSON.parse(readFileSync(manifestPath, 'utf8'))).not.toHaveProperty(
      'hosts',
    )

    expect(run('add', 'react@1.0.0', ...args).code).toBe(0)

    writeFileSync(
      join(home, '.atlas', 'rules', 'user.md'),
      '# Favorite tools\n',
    )

    expect(run('sync', ...args, '--dry-run').stdout).toContain(
      'Would sync guidance',
    )

    expect(
      readFileSync(join(home, '.claude', 'CLAUDE.md'), 'utf8'),
    ).not.toContain('Favorite tools')

    expect(run('sync', ...args).code).toBe(0)
    expect(run('update', ...args).code).toBe(0)

    const cline = readFileSync(
      join(home, '.cline', 'rules', 'atlas.md'),
      'utf8',
    )

    expect(cline).toStartWith('<!-- atlas:begin')
    expect(cline).toContain('# Favorite tools')

    for (const file of existing) {
      const body = readFileSync(join(home, file), 'utf8')
      expect(body).toStartWith('# User preferences\r\n\r\n')
      expect(body.match(/<!-- atlas:begin/g)).toHaveLength(1)

      if (file === '.gemini/GEMINI.md') {
        expect(body).toMatch(/-->\r\n@AGENTS\.md\r\n<!-- atlas:end -->\r\n$/)
      } else {
        expect(body).toContain('<!-- pack: react@1.0.0 -->')
        expect(body).toContain('# Favorite tools')
      }
    }

    const doctor = run('doctor', ...args)
    expect(doctor.code).toBe(0)

    expect(doctor.stdout).toMatch(
      diagnosticRow(
        'warn',
        'cursor',
        'Cursor is unsupported for user guidance.',
      ),
    )

    expect(doctor.stdout).toMatch(
      diagnosticRow('ok', '~/.cline/rules/atlas.md'),
    )

    expect(existsSync(join(home, '.atlas', 'atlas.lock.json'))).toBe(true)
  },
)

homeTest(
  'explicit user hosts can select Gemini alone and skip detected hosts',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const run = runner(cwd)
    const args = ['--scope', 'user', '--home', home]
    mkdirSync(join(home, '.atlas'))
    mkdirSync(join(home, '.claude'))
    const manifest = join(home, '.atlas', 'atlas.json')

    writeFileSync(
      manifest,
      JSON.stringify({
        schema: 1,
        hosts: ['gemini', 'muse'],
        packs: { core: '1.0.0' },
      }),
    )

    expect(run('init', ...args).code).toBe(0)
    expect(existsSync(join(home, '.claude', 'CLAUDE.md'))).toBe(false)

    expect(readFileSync(join(home, '.gemini', 'AGENTS.md'), 'utf8')).toContain(
      '<!-- pack: core@1.0.0 -->',
    )

    expect(readFileSync(join(home, '.gemini', 'GEMINI.md'), 'utf8')).toContain(
      '@AGENTS.md',
    )

    expect(run('doctor', ...args).stdout).toMatch(diagnosticRow('warn', 'muse'))

    writeFileSync(
      manifest,
      JSON.stringify({ schema: 1, hosts: ['all'], packs: {} }),
    )

    expect(run('sync', ...args).stderr).toContain(
      'Expected hosts to be an array of Atlas host IDs',
    )
  },
)

homeTest(
  'selects the active Codex override and Copilot home while ignoring external overrides',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const scope = ['--scope', 'user', '--home', home]
    emptyProfile(home, ['codex', 'copilot'])
    mkdirSync(join(home, 'codex'))
    mkdirSync(join(home, 'copilot'))
    const override = join(home, 'codex/AGENTS.override.md')
    writeFileSync(override, '# Active\n')
    const run = runner(cwd, { CODEX_HOME: 'codex', COPILOT_HOME: 'copilot' })
    expect(run('sync', ...scope).code).toBe(0)
    expect(readFileSync(override, 'utf8')).toBe('# Active\n\n' + userSection)
    expect(existsSync(join(home, 'codex/AGENTS.md'))).toBe(false)

    expect(
      readFileSync(join(home, 'copilot/copilot-instructions.md'), 'utf8'),
    ).toBe(userSection)

    const doctor = run('doctor', ...scope)
    expect(doctor.code).toBe(0)

    expect(doctor.stdout).toMatch(
      diagnosticRow('ok', '~/codex/AGENTS.override.md'),
    )

    const hosts = run('hosts', ...scope, '--json')
    expect(hosts.code).toBe(0)

    expect(JSON.parse(hosts.stdout)).toContainEqual(
      expect.objectContaining({ id: 'codex', instructionFile: override }),
    )

    writeFileSync(override, '')
    expect(run('sync', ...scope).code).toBe(0)
    expect(readFileSync(override, 'utf8')).toBe('')

    expect(readFileSync(join(home, 'codex/AGENTS.md'), 'utf8')).toBe(
      userSection,
    )

    symlinkSync(cwd, join(home, 'escape'))

    const outside = runner(cwd, {
      CODEX_HOME: join(cwd, 'outside'),
      COPILOT_HOME: join(home, 'escape'),
    })

    expect(outside('sync', ...scope).code).toBe(0)
    expect(existsSync(join(cwd, 'outside'))).toBe(false)
    expect(existsSync(join(cwd, 'copilot-instructions.md'))).toBe(false)

    expect(readFileSync(join(home, '.codex/AGENTS.md'), 'utf8')).toBe(
      userSection,
    )

    expect(
      readFileSync(join(home, '.copilot/copilot-instructions.md'), 'utf8'),
    ).toBe(userSection)
  },
)

homeTest(
  'rejects forbidden instruction destinations through overrides and resolved links',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const scope = ['--scope', 'user', '--home', home]
    emptyProfile(home, ['codex', 'copilot'])
    const direct = runner(cwd, { CODEX_HOME: '.agents/codex' })
    expect(direct('sync', ...scope).code).toBe(1)
    expect(existsSync(join(home, '.agents'))).toBe(false)
    mkdirSync(join(home, '.agents'))
    symlinkSync('.agents', join(home, 'linked'))
    const aliased = runner(cwd, { COPILOT_HOME: 'linked' })
    expect(aliased('sync', ...scope).code).toBe(1)

    expect(existsSync(join(home, '.agents/copilot-instructions.md'))).toBe(
      false,
    )

    expect(existsSync(join(home, '.codex/AGENTS.md'))).toBe(false)
  },
)

homeTest.each([
  ['codex', 'CODEX_HOME', 'AGENTS.md'],
  ['copilot', 'COPILOT_HOME', 'copilot-instructions.md'],
] as const)(
  '%s resolves an in-home override against the personal home',
  (host, variable, name) => {
    const cwd = fixture()
    const home = homeFixture()
    emptyProfile(home, [host])
    const override = join(home, 'host-override')
    mkdirSync(override)
    const outsideOverride = join(home, 'other.md')
    const insideOverride = join(override, 'guide.md')
    for (const file of [outsideOverride, insideOverride])
      writeFileSync(file, '# User guide\n')
    const requested = join(override, name)
    const args = ['sync', '--scope', 'user', '--home', home]
    const run = runner(cwd, { [variable]: override })
    symlinkSync(outsideOverride, requested)
    const sibling = run(...args)
    expect(sibling.code).toBe(0)

    expect(sibling.stdout).toContain(
      shownPath(`${requested} -> ${realpathSync(outsideOverride)}`),
    )

    expect(readFileSync(outsideOverride, 'utf8')).toContain('<!-- atlas:begin')
    rmSync(requested)

    const outsideHome = join(cwd, 'outside.md')
    writeFileSync(outsideHome, '# Outside the selected home\n')
    symlinkSync(outsideHome, requested)
    expect(run(...args).code).toBe(1)

    expect(readFileSync(outsideHome, 'utf8')).toBe(
      '# Outside the selected home\n',
    )

    rmSync(requested)
    symlinkSync(insideOverride, requested)
    const result = run(...args)
    expect(result.code).toBe(0)

    expect(result.stdout).toContain(
      shownPath(`${requested} -> ${realpathSync(insideOverride)}`),
    )

    expect(readFileSync(insideOverride, 'utf8')).toContain('<!-- atlas:begin')
  },
)

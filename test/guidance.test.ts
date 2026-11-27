import { createHash } from 'node:crypto'
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { expect } from 'bun:test'

import { createFile } from '../src/files/index.ts'
import {
  createProject,
  initProject,
  syncProject,
} from '../src/project/index.ts'
import { directory, homeDirectory, homeTest, test } from './support/homes.ts'

const cli = join(import.meta.dir, '..', 'src', 'cli.ts')

function fixture() {
  return directory('atlas-guidance-')
}

function homeFixture() {
  return homeDirectory('atlas-guidance-home-')
}

function runner(cwd: string, env: NodeJS.ProcessEnv = {}) {
  return (...args: string[]) => {
    const result = Bun.spawnSync([process.execPath, cli, ...args], {
      cwd,
      env: {
        ...process.env,
        PATH: '',
        CODEX_HOME: '',
        COPILOT_HOME: '',
        ...env,
      },
    })
    return {
      code: result.exitCode,
      stdout: result.stdout.toString(),
      stderr: result.stderr.toString(),
    }
  }
}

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

test('renders sorted project rules before packs in manifest order without locking rules', () => {
  const cwd = fixture()
  const run = runner(cwd)
  expect(run('init').code).toBe(0)
  const rules = join(cwd, '.atlas', 'rules')
  const template = readFileSync(join(rules, 'project.md'), 'utf8')
  for (const heading of [
    '# Project rules',
    '## Sources of truth',
    '## Working commands and validation',
    '## Authority and Git',
    '## Replaced pack rules',
  ]) {
    expect(template).toContain(heading + '\n<!-- ')
  }
  writeFileSync(join(rules, 'z.md'), 'Last authored rule\n')
  writeFileSync(join(rules, 'a.md'), 'First authored rule\n')
  writeFileSync(
    join(cwd, 'atlas.json'),
    JSON.stringify({ schema: 1, packs: { react: '1.0.0', core: '1.0.0' } }),
  )
  expect(run('sync').code).toBe(0)
  const output = readFileSync(join(cwd, 'AGENTS.md'), 'utf8')
  expect(output.match(/<!-- (?:rules|pack): .* -->/g)).toEqual([
    '<!-- rules: .atlas/rules/a.md -->',
    '<!-- rules: .atlas/rules/project.md -->',
    '<!-- rules: .atlas/rules/z.md -->',
    '<!-- pack: react@1.0.0 -->',
    '<!-- pack: core@1.0.0 -->',
  ])
  const lock = readFileSync(join(cwd, 'atlas.lock.json'))
  writeFileSync(join(rules, 'a.md'), 'Revised authored rule\n')
  expect(run('doctor').code).toBe(1)
  expect(run('sync').code).toBe(0)
  expect(readFileSync(join(cwd, 'AGENTS.md'), 'utf8')).toContain(
    'Revised authored rule',
  )
  expect(readFileSync(join(cwd, 'atlas.lock.json'))).toEqual(lock)
})

test('rejects symlinked rules, symlinked rules directories and directories named as rules', () => {
  const cwd = fixture()
  const run = runner(cwd)
  expect(run('init').code).toBe(0)
  const outside = fixture()
  writeFileSync(join(outside, 'outside.md'), 'Outside the rules directory')
  const rules = join(cwd, '.atlas', 'rules')
  const invalid = join(rules, 'outside.md')
  symlinkSync(join(outside, 'outside.md'), invalid, 'file')
  expect(run('sync').stderr).toContain('Expected a regular file')
  rmSync(invalid)
  linkSync(join(outside, 'outside.md'), invalid)
  expect(run('sync').stderr).toContain('Hard links are unsupported')
  rmSync(invalid)
  mkdirSync(invalid)
  expect(run('sync').stderr).toContain('Expected a regular file')
  rmSync(rules, { recursive: true })
  symlinkSync(outside, rules, 'dir')
  expect(run('sync', '--dry-run').stderr).toContain(
    '.atlas/rules must be a real directory',
  )
  expect(readFileSync(join(cwd, 'AGENTS.md'), 'utf8')).not.toContain(
    'Outside the rules directory',
  )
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
  expect(doctor.stdout).toContain('WARN AGENTS.md: Remove the old link')
})

test('doctor requires an active Claude import and accepts a bridge in .claude', () => {
  const cwd = fixture()
  const run = runner(cwd)
  expect(run('init').code).toBe(0)
  const bridge = join(cwd, 'CLAUDE.md')
  for (const text of [
    'Use `@AGENTS.md` in examples.\n',
    '```md\n@AGENTS.md\n```\n',
    '<!-- @AGENTS.md -->\n',
    '@AGENTS.md.bak\n',
  ]) {
    writeFileSync(bridge, text)
    expect(run('doctor').stdout).toContain('FAIL CLAUDE.md:')
  }
  writeFileSync(bridge, '# Claude rules\n\nUse `examples`.\n\n@AGENTS.md\n')
  expect(run('doctor').code).toBe(0)
  rmSync(bridge)
  expect(run('doctor').stdout).toContain('FAIL CLAUDE.md:')
  mkdirSync(join(cwd, '.claude'))
  writeFileSync(join(cwd, '.claude', 'CLAUDE.md'), '@../AGENTS.md\n')
  expect(run('doctor').code).toBe(0)
})

test('doctor warns at both host size budgets based on file bytes', () => {
  const cwd = fixture()
  const run = runner(cwd)
  expect(run('init').code).toBe(0)
  const target = join(cwd, 'AGENTS.md')
  const generated = readFileSync(target, 'utf8')
  writeFileSync(
    target,
    generated +
      'é'.repeat(Math.ceil((24500 - Buffer.byteLength(generated)) / 2)),
  )
  const smaller = run('doctor')
  expect(smaller.code).toBe(0)
  expect(smaller.stdout).toContain('24,000-byte')
  expect(smaller.stdout).not.toContain('32,768-byte')
  writeFileSync(target, generated + 'é'.repeat(17000))
  const larger = run('doctor')
  expect(larger.code).toBe(0)
  expect(larger.stdout).toContain('24,000-byte')
  expect(larger.stdout).toContain('32,768-byte')
})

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
    writeFileSync(join(bin, 'gemini'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    writeFileSync(join(bin, 'cursor'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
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
    expect(doctor.stdout).toContain(
      'WARN cursor: Cursor is unsupported for user guidance.',
    )
    expect(doctor.stdout).toContain('OK ~/.cline/rules/atlas.md')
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
    expect(run('doctor', ...args).stdout).toContain('WARN muse:')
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
  'Codex config is inserted at top level and an existing smaller value stays untouched',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const codex = join(home, 'custom-codex')
    const run = runner(cwd, { CODEX_HOME: codex })
    const args = ['--scope', 'user', '--home', home]
    mkdirSync(codex)
    const config = join(codex, 'config.toml')
    const before =
      '# Settings\r\n[profiles.review]\r\nproject_doc_max_bytes = 2048\r\n'
    writeFileSync(config, before)
    expect(run('init', ...args).code).toBe(0)
    expect(existsSync(join(codex, 'AGENTS.md'))).toBe(true)
    expect(readFileSync(config, 'utf8')).toBe(
      'project_doc_max_bytes = 65536\r\n' + before,
    )
    writeFileSync(config, '"project_doc_max_bytes" = 32_768\r\n' + before)
    const preview = run('sync', ...args, '--dry-run')
    expect(preview.code).toBe(0)
    expect(preview.stdout).not.toContain('Would set')
    expect(run('sync', ...args).code).toBe(0)
    expect(readFileSync(config, 'utf8')).toBe(
      '"project_doc_max_bytes" = 32_768\r\n' + before,
    )
    const doctor = run('doctor', ...args)
    expect(doctor.code).toBe(0)
    expect(doctor.stdout).toContain(
      'WARN ~/custom-codex/config.toml: project_doc_max_bytes is 32768',
    )
    writeFileSync(config, before)
    expect(run('sync', ...args, '--dry-run').stdout).toContain(
      'Would set project_doc_max_bytes = 65536',
    )
    expect(readFileSync(config, 'utf8')).toBe(before)
  },
)

homeTest(
  'user write preflights all guides and honors the scope write lock',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const run = runner(cwd)
    const args = ['--scope', 'user', '--home', home]
    mkdirSync(join(home, '.codex'))
    mkdirSync(join(home, '.claude'))
    expect(run('init', ...args).code).toBe(0)
    const lock = join(home, '.atlas', '.write-lock')
    mkdirSync(lock)
    expect(run('sync', ...args).stderr).toContain('~/.atlas/.write-lock')
    rmSync(lock, { recursive: true })
    const agents = join(home, '.codex', 'AGENTS.md')
    const before = readFileSync(agents)
    const claude = join(home, '.claude', 'CLAUDE.md')
    writeFileSync(
      claude,
      readFileSync(claude, 'utf8').replace(
        '<!-- atlas:end -->',
        'Edited\n<!-- atlas:end -->',
      ),
    )
    expect(run('add', 'react', ...args).stderr).toContain(
      'The Atlas section in ~/.claude/CLAUDE.md was edited.',
    )
    expect(readFileSync(agents)).toEqual(before)
    expect(
      readFileSync(join(home, '.atlas', 'atlas.json'), 'utf8'),
    ).not.toContain('react')
  },
)

const projectGenerated =
  'Generated by Atlas from .atlas/rules and the packs pinned in atlas.json. Edit those, then run atlas sync.'
const userGenerated =
  'Generated by Atlas from ~/.atlas/rules and the packs pinned in ~/.atlas/atlas.json. Edit those, then run atlas sync --scope user.'
// Digests computed externally with shasum -a 256 over the respective LF-terminated body.
const projectSection = `<!-- atlas:begin sha256=4c1f69b43dfbb272ff69429a13fce2c24b7ed8498892eb292526f3f2d23e427c -->
${projectGenerated}
Rules from .atlas/rules take precedence over any pack rule they contradict.
Order: project rules, then pack rules.
<!-- atlas:end -->
`
const userSection = `<!-- atlas:begin sha256=e2a891975426402cfa76c3e08eef783ef142efc5696e9b69ac80fecc4c2f6086 -->
${userGenerated}
Rules from ~/.atlas/rules take precedence over any pack rule they contradict.
Order: personal rules, then pack rules.
<!-- atlas:end -->
`

function emptyProfile(root: string, hosts?: string[]) {
  mkdirSync(join(root, '.atlas'), { recursive: true })
  const manifest = join(root, hosts ? '.atlas/atlas.json' : 'atlas.json')
  writeFileSync(
    manifest,
    JSON.stringify({ schema: 1, packs: {}, ...(hosts ? { hosts } : {}) }),
  )
}

test('project init refuses symlinked paths and doctor accepts a Claude link to AGENTS.md', () => {
  const cwd = fixture()
  const outside = fixture()
  const run = runner(cwd)
  writeFileSync(join(outside, 'AGENTS.md'), '# Outside\n')
  symlinkSync(join(outside, 'AGENTS.md'), join(cwd, 'AGENTS.md'))
  expect(run('init').code).toBe(1)
  expect(readFileSync(join(outside, 'AGENTS.md'), 'utf8')).toBe('# Outside\n')
  expect(existsSync(join(cwd, '.atlas/rules/project.md'))).toBe(false)
  rmSync(join(cwd, 'AGENTS.md'))
  symlinkSync(outside, join(cwd, '.claude'))
  expect(run('init').code).toBe(1)
  expect(existsSync(join(cwd, '.atlas/rules/project.md'))).toBe(false)
  expect(existsSync(join(outside, 'CLAUDE.md'))).toBe(false)
  rmSync(join(cwd, '.claude'))
  expect(run('init').code).toBe(0)
  rmSync(join(cwd, 'CLAUDE.md'))
  symlinkSync('AGENTS.md', join(cwd, 'CLAUDE.md'))
  expect(run('doctor').code).toBe(0)
})

homeTest(
  'user sync follows in-home parent and leaf symlinks and reports both paths',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const run = runner(cwd)
    const scope = ['--scope', 'user', '--home', home]
    emptyProfile(home, ['codex'])
    const linked = join(home, '.codex/AGENTS.md')
    const dotfiles = join(home, 'dotfiles')
    const physical = join(dotfiles, 'private.md')
    mkdirSync(dotfiles)
    symlinkSync('dotfiles', join(home, '.codex'))
    symlinkSync('private.md', join(dotfiles, 'AGENTS.md'))
    writeFileSync(physical, '# Authored\n')
    // The report names the spelled path and the resolved file Atlas writes.
    const route = `${linked} -> ${realpathSync(physical)}`
    const preview = run('sync', ...scope, '--dry-run')
    expect(preview.code).toBe(0)
    expect(preview.stdout).toContain(route)
    expect(readFileSync(physical, 'utf8')).toBe('# Authored\n')
    const synced = run('sync', ...scope)
    expect(synced.code).toBe(0)
    expect(synced.stdout).toContain(route)
    expect(synced.stdout).toContain(
      `${join(home, '.codex/config.toml')} -> ${join(realpathSync(dotfiles), 'config.toml')}`,
    )
    expect(lstatSync(linked).isSymbolicLink()).toBe(true)
    expect(readFileSync(physical, 'utf8')).toBe('# Authored\n\n' + userSection)
    expect(readFileSync(join(dotfiles, 'config.toml'), 'utf8')).toBe(
      'project_doc_max_bytes = 65536\n',
    )
  },
)

homeTest(
  'user sync refuses escaping leaf symlinks and hard-linked instruction files',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const run = runner(cwd)
    const scope = ['--scope', 'user', '--home', home]
    emptyProfile(home, ['claude'])
    mkdirSync(join(home, '.claude'))
    const file = join(home, '.claude/CLAUDE.md')
    const outside = join(cwd, 'outside.md')
    writeFileSync(outside, '# Keep this\n')
    symlinkSync(outside, file)
    const refused = run('sync', ...scope)
    expect(refused.code).toBe(1)
    expect(refused.stderr).toContain(`${file} -> ${outside}`)
    expect(readFileSync(outside, 'utf8')).toBe('# Keep this\n')
    rmSync(file)
    linkSync(outside, file)
    const hardLinked = run('sync', ...scope)
    expect(hardLinked.code).toBe(1)
    expect(hardLinked.stderr).toContain('multiple hard links')
    expect(readFileSync(file, 'utf8')).toBe('# Keep this\n')
    expect(lstatSync(file).ino).toBe(lstatSync(outside).ino)
    expect(existsSync(join(home, '.atlas/atlas.lock.json'))).toBe(false)
  },
)

test('project sync preserves an AGENTS.md edit injected immediately before rename', async () => {
  const cwd = fixture()
  emptyProfile(cwd)
  const target = join(cwd, 'AGENTS.md')
  writeFileSync(target, '# Before\n')
  const project = createProject(cwd, 'project', undefined, () =>
    writeFileSync(target, '# Concurrent edit\n'),
  )
  await expect(syncProject(project)).rejects.toThrow(
    'AGENTS.md changed during sync. Rerun the command. Already written: none.',
  )
  expect(readFileSync(target, 'utf8')).toBe('# Concurrent edit\n')
  expect(existsSync(join(cwd, 'atlas.lock.json'))).toBe(false)
})

homeTest.each(['.claude/CLAUDE.md', '.codex/config.toml'])(
  'user sync stops at an edit to %s and reports earlier writes',
  async (changed) => {
    const cwd = fixture()
    const home = homeFixture()
    emptyProfile(home, ['claude', 'codex'])
    for (const dir of ['.claude', '.codex']) mkdirSync(join(home, dir))
    const target = join(home, changed)
    writeFileSync(target, '# Before\n')
    const project = createProject(cwd, 'user', home, (path) => {
      if (path === target) writeFileSync(target, '# Concurrent edit\n')
    })
    const written = changed.endsWith('.toml')
      ? '~/.codex/AGENTS.md, ~/.claude/CLAUDE.md'
      : '~/.codex/AGENTS.md'
    await expect(syncProject(project)).rejects.toThrow(
      `~/${changed} changed during sync. Rerun the command. Already written: ${written}.`,
    )
    expect(readFileSync(target, 'utf8')).toBe('# Concurrent edit\n')
    expect(readFileSync(join(home, '.codex/AGENTS.md'), 'utf8')).toBe(
      userSection,
    )
    if (changed.endsWith('.toml'))
      expect(readFileSync(join(home, '.claude/CLAUDE.md'), 'utf8')).toBe(
        userSection,
      )
    else expect(existsSync(join(home, '.codex/config.toml'))).toBe(false)
    expect(existsSync(join(home, '.atlas/atlas.lock.json'))).toBe(false)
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
    expect(doctor.stdout).toContain('OK ~/codex/AGENTS.override.md')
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

homeTest(
  'user init scaffolds personal rules in an existing rules directory and renders the user line',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const scope = ['--scope', 'user', '--home', home]
    const rules = join(home, '.atlas/rules')
    mkdirSync(rules, { recursive: true })
    mkdirSync(join(home, '.codex'))
    const run = runner(cwd)
    expect(run('init', ...scope).code).toBe(0)
    const personal = join(rules, 'personal.md')
    expect(readFileSync(personal, 'utf8')).toBe(
      '# Personal rules\n<!-- Add instructions that apply to your work across projects. -->\n',
    )
    expect(existsSync(join(rules, 'project.md'))).toBe(false)
    expect(readFileSync(join(home, '.codex/AGENTS.md'), 'utf8')).toContain(
      `${userGenerated}\n`,
    )
    writeFileSync(personal, '# My personal work\n')
    expect(run('init', ...scope).code).toBe(0)
    expect(readFileSync(personal, 'utf8')).toBe('# My personal work\n')
  },
)

test('init preflights all targets before publishing a rule scaffold or bridge', () => {
  const cwd = fixture()
  const run = runner(cwd)
  const rules = join(cwd, '.atlas/rules')
  mkdirSync(rules, { recursive: true })
  writeFileSync(join(cwd, 'AGENTS.md'), '<!-- atlas:end -->\n')
  expect(run('init').code).toBe(1)
  for (const path of [
    '.atlas/rules/project.md',
    'CLAUDE.md',
    'atlas.json',
    'atlas.lock.json',
  ]) {
    expect(existsSync(join(cwd, path))).toBe(false)
  }
  rmSync(join(cwd, 'AGENTS.md'))
  expect(run('init').code).toBe(0)
  expect(readFileSync(join(rules, 'project.md'), 'utf8')).toStartWith(
    '# Project rules\n',
  )
  expect(readFileSync(join(cwd, 'CLAUDE.md'), 'utf8')).toBe('@AGENTS.md\n')
  expect(readFileSync(join(cwd, 'AGENTS.md'), 'utf8')).toContain(
    `${projectGenerated}\n`,
  )
})

test('init preserves scaffold and bridge files created by another writer after planning', async () => {
  const cwd = fixture()
  const rules = join(cwd, '.atlas/rules')
  const scaffold = join(rules, 'project.md')
  const bridge = join(cwd, 'CLAUDE.md')
  const project = createProject(cwd, 'project', undefined, () => {
    mkdirSync(rules, { recursive: true })
    writeFileSync(scaffold, '# Authored project rules\n')
    writeFileSync(bridge, '# Authored Claude guide\n\n@AGENTS.md\n')
  })
  await initProject(project)
  expect(readFileSync(scaffold, 'utf8')).toBe('# Authored project rules\n')
  expect(readFileSync(bridge, 'utf8')).toBe(
    '# Authored Claude guide\n\n@AGENTS.md\n',
  )
  expect(runner(cwd)('doctor').code).toBe(0)
  expect(readFileSync(join(cwd, 'AGENTS.md'), 'utf8')).toContain(
    '# Authored project rules\n',
  )
})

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

homeTest(
  'Codex config rejects invalid UTF-8, splices valid bytes, and warns on non-integers',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const scope = ['--scope', 'user', '--home', home]
    emptyProfile(home, ['codex'])
    mkdirSync(join(home, '.codex'))
    const config = join(home, '.codex/config.toml')
    const run = runner(cwd)
    const invalid = Buffer.from([0x23, 0x20, 0xff, 0x0a])
    writeFileSync(config, invalid)
    const refused = run('sync', ...scope)
    expect(refused.code).toBe(1)
    expect(refused.stderr).toContain('~/.codex/config.toml is not valid UTF-8')
    expect(readFileSync(config)).toEqual(invalid)
    expect(existsSync(join(home, '.codex/AGENTS.md'))).toBe(false)
    const authored =
      '# Café\r\n[profiles.review]\r\nproject_doc_max_bytes = 65536.0\r\n'
    writeFileSync(config, '\uFEFF' + authored)
    expect(run('sync', ...scope).code).toBe(0)
    expect(readFileSync(config, 'utf8')).toBe(
      '\uFEFFproject_doc_max_bytes = 65536\r\n' + authored,
    )
    const valid = run('doctor', ...scope)
    expect(valid.code).toBe(0)
    expect(valid.stdout).toContain('OK ~/.codex/config.toml')
    for (const value of ['"65536"', '65536.0', '6.5536e4', '65536.5']) {
      const invalid = `project_doc_max_bytes = ${value}\n`
      writeFileSync(config, invalid)
      expect(run('sync', ...scope).code).toBe(0)
      expect(readFileSync(config, 'utf8')).toBe(invalid)
      const doctor = run('doctor', ...scope)
      expect(doctor.code).toBe(0)
      expect(doctor.stdout).toContain(
        'WARN ~/.codex/config.toml: project_doc_max_bytes must be a nonnegative integer.',
      )
    }
  },
)

homeTest(
  'user add resolves relative descriptor arguments from the working directory',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const elsewhere = fixture()
    const scope = ['--scope', 'user', '--home', home]
    emptyProfile(home, ['claude'])
    const pack = join(cwd, 'catalog', 'review')
    mkdirSync(pack, { recursive: true })
    writeFileSync(join(pack, 'rules.md'), '# User review rules\n')
    writeFileSync(
      join(pack, '1.0.0.json'),
      JSON.stringify({
        schema: 1,
        name: 'review',
        version: '1.0.0',
        resources: [{ kind: 'instructions', path: 'rules.md' }],
      }),
    )
    expect(
      runner(cwd)('add', './catalog/review/1.0.0.json', ...scope).code,
    ).toBe(0)
    const manifest = JSON.parse(
      readFileSync(join(home, '.atlas/atlas.json'), 'utf8'),
    )
    // A source outside the home is stored relative to the home's resolved path.
    expect(Object.values(manifest.sources)).toEqual([
      relative(realpathSync(home), join(cwd, 'catalog')),
    ])
    const file = join(home, '.claude/CLAUDE.md')
    rmSync(file)
    expect(runner(elsewhere)('sync', ...scope).code).toBe(0)
    expect(readFileSync(file, 'utf8')).toContain('# User review rules\n')
  },
)

homeTest(
  'user source add stores a local catalog relative to the home and renders its packs',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const elsewhere = fixture()
    const scope = ['--scope', 'user', '--home', home]
    emptyProfile(home, ['codex'])
    const pack = join(cwd, 'personal', 'packs', 'habits')
    mkdirSync(pack, { recursive: true })
    writeFileSync(join(pack, '1.0.0.md'), '# Personal habits\n')
    writeFileSync(
      join(pack, '1.0.0.json'),
      JSON.stringify({
        schema: 1,
        name: 'habits',
        version: '1.0.0',
        resources: [{ kind: 'instructions', path: '1.0.0.md' }],
      }),
    )
    expect(
      runner(cwd)('source', 'add', 'personal', './personal/packs', ...scope)
        .code,
    ).toBe(0)
    const manifest = JSON.parse(
      readFileSync(join(home, '.atlas/atlas.json'), 'utf8'),
    )
    expect(manifest.sources).toEqual({
      personal: relative(realpathSync(home), join(cwd, 'personal', 'packs')),
    })
    expect(runner(elsewhere)('add', 'personal/habits', ...scope).code).toBe(0)
    expect(readFileSync(join(home, '.codex/AGENTS.md'), 'utf8')).toContain(
      '# Personal habits\n',
    )
    expect(existsSync(join(cwd, 'atlas.json'))).toBe(false)
  },
)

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

homeTest(
  'a Claude guide linked to the user manifest is rejected before reconciliation writes',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    emptyProfile(home, ['claude', 'codex'])
    const manifest = join(home, '.atlas/atlas.json')
    const original = readFileSync(manifest)
    mkdirSync(join(home, '.claude'))
    symlinkSync(manifest, join(home, '.claude/CLAUDE.md'))
    const result = runner(cwd)('sync', '--scope', 'user', '--home', home)
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('overlaps Atlas state')
    expect(readFileSync(manifest)).toEqual(original)
    expect(readdirSync(join(home, '.atlas'))).toEqual(['atlas.json'])
    expect(existsSync(join(home, '.codex'))).toBe(false)
  },
)

homeTest(
  'refuses guidance aliased to .rules or to a second planned guide',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    emptyProfile(home, ['claude', 'codex'])
    mkdirSync(join(home, '.codex'))
    mkdirSync(join(home, '.claude'))
    const linked = join(home, '.claude/CLAUDE.md')
    const args = ['sync', '--scope', 'user', '--home', home]
    for (const [alias, message] of [
      ['.rules', 'Refusing reserved destination'],
      ['.codex/AGENTS.md', 'Multiple planned destinations'],
    ] as const) {
      const file = join(home, alias)
      writeFileSync(file, '# My instructions\n')
      symlinkSync(file, linked)
      const result = runner(cwd)(...args)
      expect(result.code).toBe(1)
      expect(result.stderr).toContain(message)
      expect(readFileSync(file, 'utf8')).toBe('# My instructions\n')
      expect(existsSync(join(home, '.codex/config.toml'))).toBe(false)
      rmSync(linked)
    }
  },
)

test('rejected init leaves an absent Atlas directory absent', () => {
  const cwd = fixture()
  writeFileSync(join(cwd, 'AGENTS.md'), '<!-- atlas:end -->\n')
  expect(runner(cwd)('init').code).toBe(1)
  expect(readdirSync(cwd)).toEqual(['AGENTS.md'])
})

test.each(['EPERM', 'ENOTSUP', 'EXDEV'])(
  'publishes a scaffold exclusively when hard linking fails with %s',
  (code) => {
    const cwd = fixture()
    const path = join(cwd, 'project.md')
    const unsupported = () => {
      throw Object.assign(new Error('Hard link unavailable'), { code })
    }
    expect(createFile(path, '# Project rules\n', unsupported)).toBe(true)
    expect(createFile(path, '# Concurrent content\n', unsupported)).toBe(false)
    expect(readFileSync(path, 'utf8')).toBe('# Project rules\n')
    expect(lstatSync(path).nlink).toBe(1)
    expect(readdirSync(cwd)).toEqual(['project.md'])
  },
)

test('a concurrent invalid bridge makes init fail and asks the user to rerun', async () => {
  const cwd = fixture()
  const bridge = join(cwd, 'CLAUDE.md')
  const project = createProject(cwd, 'project', undefined, () => {
    writeFileSync(bridge, '# Authored Claude guide without the import\n')
  })
  await expect(initProject(project)).rejects.toThrow('Rerun atlas init')
  expect(readFileSync(bridge, 'utf8')).toBe(
    '# Authored Claude guide without the import\n',
  )
  expect(existsSync(join(cwd, 'AGENTS.md'))).toBe(false)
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
      `${requested} -> ${realpathSync(outsideOverride)}`,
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
      `${requested} -> ${realpathSync(insideOverride)}`,
    )
    expect(readFileSync(insideOverride, 'utf8')).toContain('<!-- atlas:begin')
  },
)

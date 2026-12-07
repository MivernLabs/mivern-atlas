import {
  rmSync,
  readFileSync,
  writeFileSync,
  symlinkSync,
  readdirSync,
  existsSync,
  renameSync,
  mkdirSync,
} from 'node:fs'
import { join } from 'node:path'
import { afterEach, test, expect } from 'bun:test'
import { bundledDescriptors } from '../../packs/catalog.generated.ts'
import {
  createProject,
  initProject,
  addPack,
  type DiagnosticJson,
} from '../../src/project/index.ts'
import { cliSupport } from '../support/index.ts'

const { removeFixtures, fixture, run } = cliSupport

afterEach(removeFixtures)

// `init` and `add` select the newest bundled version of each pack.
function latestVersions(): Map<string, string> {
  const latest = new Map<string, string>()

  for (const {
    descriptor: { name, version },
  } of bundledDescriptors) {
    const current = latest.get(name)

    if (current === undefined || Bun.semver.order(version, current) > 0)
      latest.set(name, version)
  }

  return latest
}

test('selects every bundled pack and renders each one in the generated guidance', () => {
  const cwd = fixture()
  const latest = latestVersions()

  expect(run(cwd, 'init').code).toBe(0)
  for (const name of latest.keys()) expect(run(cwd, 'add', name).code).toBe(0)
  const generated = readFileSync(join(cwd, 'AGENTS.md'), 'utf8')
  for (const [name, version] of latest)
    expect(generated).toContain(`<!-- pack: ${name}@${version} -->`)
  const doctor = run(cwd, 'doctor', '--json')
  expect(doctor.code).toBe(0)
  const diagnostics: DiagnosticJson[] = JSON.parse(doctor.stdout)

  expect(diagnostics).toContainEqual(
    expect.objectContaining({
      file: 'AGENTS.md',
      level: 'ok',
      message: 'Generated guidance matches the rules and pins.',
    }),
  )

  expect(diagnostics.filter(({ level }) => level === 'warn')).toEqual([
    expect.objectContaining({
      file: 'AGENTS.md',
      message: expect.stringContaining('Codex guidance chain uses'),
    }),
    expect.objectContaining({
      file: 'AGENTS.md',
      message: expect.stringContaining('Antigravity guidance file uses'),
    }),
  ])
})

test('initializes, adds a pack, and deterministically restores guidance from pins', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'add', 'react').code).toBe(0)
  const manifest = JSON.parse(readFileSync(join(cwd, 'atlas.json'), 'utf8'))
  const latest = latestVersions()

  expect(manifest.packs).toEqual({
    core: latest.get('core'),
    react: latest.get('react'),
  })

  const target = join(cwd, 'AGENTS.md')
  const generated = readFileSync(target, 'utf8')
  expect(generated).toContain('<!-- pack: react@1.0.0 -->')
  rmSync(target)
  expect(run(cwd, 'doctor', '--json').code).toBe(1)
  expect(run(cwd, 'sync').code).toBe(0)
  expect(readFileSync(target, 'utf8')).toBe(generated)
  expect(run(cwd, 'doctor').code).toBe(0)

  expect(run(cwd, 'update').stdout).toContain(
    'current in the configured sources',
  )
})

test('preserves authored instructions and detects local edits before changing pins', () => {
  const cwd = fixture()
  const authored = join(cwd, 'AGENTS.md')
  const manifest = join(cwd, 'atlas.json')
  writeFileSync(authored, '# Local policy\n')
  expect(run(cwd, 'init').code).toBe(0)

  expect(readFileSync(authored, 'utf8')).toStartWith(
    '# Local policy\n\n<!-- atlas:begin',
  )

  expect(run(cwd, 'doctor').code).toBe(0)
  const before = readFileSync(manifest, 'utf8')

  writeFileSync(
    authored,
    readFileSync(authored, 'utf8').replace(
      '<!-- atlas:end -->',
      'A local change.\n<!-- atlas:end -->',
    ),
  )

  expect(run(cwd, 'add', 'react').stderr).toContain(
    'The Atlas section in AGENTS.md was edited.',
  )

  expect(readFileSync(manifest, 'utf8')).toBe(before)
  expect(readFileSync(authored, 'utf8')).toContain('A local change.')
})

test('the edited-section advice clears the error by moving edits into rules or by deleting the section', () => {
  const cwd = fixture()
  const agents = join(cwd, 'AGENTS.md')
  const rules = join(cwd, '.atlas/rules/project.md')
  writeFileSync(agents, '# Local policy\n')
  expect(run(cwd, 'init').code).toBe(0)
  const heading = '## Sources of truth\n'
  const edit = '- Read docs/spec.md first.\n'
  const insert = (text: string) => text.replace(heading, heading + edit)
  writeFileSync(agents, insert(readFileSync(agents, 'utf8')))
  const edited = run(cwd, 'sync')
  expect(edited.code).toBe(1)
  expect(edited.stderr).toContain('The Atlas section in AGENTS.md was edited.')

  expect(edited.stderr).toContain(
    'Move those edits into .atlas/rules/*.md, then run atlas sync.',
  )

  expect(run(cwd, 'doctor').code).toBe(1)
  writeFileSync(rules, insert(readFileSync(rules, 'utf8')))
  const moved = run(cwd, 'sync')
  expect(moved.stderr).toBe('')
  expect(moved.code).toBe(0)
  expect(run(cwd, 'doctor').code).toBe(0)
  expect(readFileSync(agents, 'utf8')).toStartWith('# Local policy\n\n')
  expect(readFileSync(agents, 'utf8').split(edit)).toHaveLength(2)

  // An edit that the rules cannot render needs the discard step.
  writeFileSync(
    agents,
    readFileSync(agents, 'utf8').replace(
      '<!-- atlas:end -->',
      'A pack edit.\n<!-- atlas:end -->',
    ),
  )

  expect(run(cwd, 'sync').stderr).toContain(
    'To discard the edits instead, delete the lines from <!-- atlas:begin to <!-- atlas:end --> and run atlas sync.',
  )

  writeFileSync(agents, '# Local policy\n')
  expect(run(cwd, 'sync').code).toBe(0)
  expect(run(cwd, 'doctor').code).toBe(0)
  expect(readFileSync(agents, 'utf8')).not.toContain('A pack edit.')
})

test('rejects an unavailable pin without silently downgrading it', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  const path = join(cwd, 'atlas.json')
  const pinned = '{"schema":1,"packs":{"core":"9.0.0"}}'
  writeFileSync(path, pinned)
  expect(run(cwd, 'sync').stderr).toContain('core@9.0.0 is unavailable')
  expect(run(cwd, 'update').code).toBe(1)
  expect(readFileSync(path, 'utf8')).toBe(pinned)
})

test('rejects a symlink as the Atlas directory', () => {
  const cwd = fixture()
  const destination = fixture()
  symlinkSync(destination, join(cwd, '.atlas'), 'dir')
  const result = run(cwd, 'init')
  expect(result.code).toBe(1)
  expect(result.stderr).toContain('.atlas must be a real directory')
  expect(result.stderr).toContain('symlink')
  expect(readdirSync(destination)).toEqual([])
  expect(existsSync(join(cwd, 'AGENTS.md'))).toBe(false)
})

test('accepts CRLF conversion of managed guidance', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  const path = join(cwd, 'AGENTS.md')
  writeFileSync(path, readFileSync(path, 'utf8').replaceAll('\n', '\r\n'))
  expect(run(cwd, 'doctor').code).toBe(0)
  expect(run(cwd, 'add', 'react').code).toBe(0)
  expect(readFileSync(path, 'utf8')).toContain('<!-- pack: react@1.0.0 -->')
})

test('refuses an unsupported manifest field without stripping it', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  const path = join(cwd, 'atlas.json')
  const manifest = '{"schema":1,"packs":{"core":"1.0.0"},"localNote":"keep"}'
  writeFileSync(path, manifest)
  const result = run(cwd, 'add', 'react')
  expect(result.code).toBe(1)
  expect(result.stderr).toContain('localNote')
  expect(readFileSync(path, 'utf8')).toBe(manifest)
})

test('supports the legacy manifest and preserves pins after moving it to the root', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  const root = join(cwd, 'atlas.json')
  const legacy = join(cwd, '.atlas/atlas.json')
  renameSync(root, legacy)
  expect(run(cwd, 'add', 'react').code).toBe(0)
  const pins = readFileSync(legacy, 'utf8')
  expect(JSON.parse(pins).packs.react).toBe('1.0.0')

  expect(run(cwd, 'doctor').stdout).toContain(
    'move this file to root atlas.json',
  )

  renameSync(legacy, root)
  expect(run(cwd, 'sync').code).toBe(0)
  expect(readFileSync(root, 'utf8')).toBe(pins)

  expect(readFileSync(join(cwd, 'AGENTS.md'), 'utf8')).toContain(
    'the packs pinned in atlas.json.',
  )

  expect(run(cwd, 'doctor').code).toBe(0)
})

test('refuses to choose between root and legacy manifests', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  const root = join(cwd, 'atlas.json')
  const legacy = join(cwd, '.atlas/atlas.json')
  const rootBefore = readFileSync(root, 'utf8')
  const legacyBefore = '{"schema":1,"packs":{"react":"1.0.0"}}'
  writeFileSync(legacy, legacyBefore)

  expect(run(cwd, 'add', 'react').stderr).toContain(
    'Both atlas.json and .atlas/atlas.json exist',
  )

  expect(run(cwd, 'doctor', '--json').code).toBe(1)
  expect(readFileSync(root, 'utf8')).toBe(rootBefore)
  expect(readFileSync(legacy, 'utf8')).toBe(legacyBefore)
})

test('doctor explains lock recovery and distinguishes edited output from stale output', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  const lock = join(cwd, '.atlas/.write-lock')
  mkdirSync(lock)
  const blocked = run(cwd, 'doctor', '--json')
  expect(blocked.code).toBe(1)

  expect(blocked.stdout).toContain(
    'If no Atlas command is running, remove .atlas/.write-lock and rerun your command.',
  )

  rmSync(lock, { recursive: true })
  const guidance = join(cwd, 'AGENTS.md')

  writeFileSync(
    guidance,
    readFileSync(guidance, 'utf8').replace(
      '<!-- atlas:end -->',
      '# Authored changes\n<!-- atlas:end -->',
    ),
  )

  const edited = run(cwd, 'doctor')
  expect(edited.code).toBe(1)
  expect(edited.stdout).toContain('Move those edits into .atlas/rules/*.md')
})

test('locks bundled exact versions and restores a missing lock without advancing the pins', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'add', 'react@1.0.0').code).toBe(0)
  const path = join(cwd, 'atlas.lock.json')
  const lock = readFileSync(path, 'utf8')

  expect(JSON.parse(lock).packs.react).toMatchObject({
    version: '1.0.0',
    source: 'atlas',
  })

  rmSync(path)
  expect(run(cwd, 'doctor', '--json').code).toBe(1)
  expect(run(cwd, 'sync', '--offline').code).toBe(0)
  expect(readFileSync(path, 'utf8')).toBe(lock)
  expect(run(cwd, 'doctor').code).toBe(0)
})

test('init adds the Claude bridge to existing projects and preserves authored Claude instructions', () => {
  const cwd = fixture()
  const path = join(cwd, 'CLAUDE.md')
  expect(run(cwd, 'init').code).toBe(0)
  expect(readFileSync(path, 'utf8')).toBe('@AGENTS.md\n')
  rmSync(path)
  expect(run(cwd, 'init').code).toBe(0)
  expect(readFileSync(path, 'utf8')).toBe('@AGENTS.md\n')
  writeFileSync(path, '# Local Claude instructions\n')
  expect(run(cwd, 'init').code).toBe(0)
  expect(readFileSync(path, 'utf8')).toBe('# Local Claude instructions\n')
  rmSync(path)
  mkdirSync(join(cwd, '.claude'))

  writeFileSync(
    join(cwd, '.claude/CLAUDE.md'),
    '# Existing Claude project rules\n',
  )

  expect(run(cwd, 'init').code).toBe(0)
  expect(() => readFileSync(path)).toThrow()
})

test.each(['project', 'user'] as const)(
  'refuses a %s state symlink introduced before guidance publication',
  async (scope) => {
    const cwd = fixture()
    const root = scope === 'project' ? cwd : fixture()
    const elsewhere = fixture()

    if (scope === 'user') mkdirSync(join(root, '.codex'))

    const original = createProject(cwd, scope, root)
    await initProject(original)
    const directory = join(root, '.atlas')

    const guide = join(
      root,
      scope === 'user' ? '.codex/AGENTS.md' : 'AGENTS.md',
    )

    const bytes = readFileSync(guide)

    const project = createProject(cwd, scope, root, () => {
      renameSync(directory, join(root, '.saved-atlas'))
      symlinkSync(elsewhere, directory, 'dir')
    })

    await expect(addPack(project, 'react')).rejects.toThrow(
      'must be a real directory',
    )

    expect(readFileSync(guide)).toEqual(bytes)
    expect(readdirSync(elsewhere)).toEqual([])
  },
)

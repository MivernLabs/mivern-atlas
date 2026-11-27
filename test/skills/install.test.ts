import {
  mkdirSync,
  writeFileSync,
  chmodSync,
  existsSync,
  readFileSync,
  statSync,
  symlinkSync,
  rmSync,
  readdirSync,
  linkSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import {
  fixture,
  homeFixture,
  localSkill,
  run,
  instructions,
} from '../support/skills.ts'
import { homeTest, test } from '../support/homes.ts'

homeTest(
  'copies an entire skill without running scripts and leaves an unselected scope untouched',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const source = localSkill(cwd)
    mkdirSync(join(source, 'assets'))
    mkdirSync(join(source, 'scripts'))
    const data = Buffer.from([0, 255, 127])
    writeFileSync(join(source, 'assets', 'icon.bin'), data)
    const script = join(source, 'scripts', 'verify')
    writeFileSync(script, '#!/bin/sh\ntouch should-not-run\n')
    chmodSync(script, 0o755)
    const options = [
      'skill',
      'add',
      './review-check',
      '--scope',
      'user',
      '--home',
      home,
      '--host',
      'codex',
      '--host',
      'claude',
    ]
    expect(run(cwd, ...options, '--dry-run').stdout).toContain('install:')
    expect(existsSync(join(home, '.agents'))).toBe(false)
    expect(run(cwd, ...options).code).toBe(0)
    expect(existsSync(join(cwd, '.agents'))).toBe(false)
    expect(existsSync(join(cwd, 'should-not-run'))).toBe(false)
    for (const host of ['.agents', '.claude']) {
      const installed = join(home, host, 'skills', 'review-check')
      expect(readFileSync(join(installed, 'SKILL.md'), 'utf8')).toBe(
        instructions,
      )
      expect(readFileSync(join(installed, 'assets', 'icon.bin'))).toEqual(data)
      if (process.platform !== 'win32')
        expect(
          statSync(join(installed, 'scripts', 'verify')).mode & 0o111,
        ).toBe(0o111)
    }
    expect(run(cwd, ...options).stdout).toContain('current:')
  },
)

homeTest(
  'adopts an identical unmanaged copy without rewriting its resources',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    const home = homeFixture()
    const base = join(home, '.claude', 'skills')
    mkdirSync(base, { recursive: true })
    const installed = localSkill(base)
    const original = statSync(join(installed, 'SKILL.md'))
    const args = [
      'skill',
      'add',
      './review-check',
      '--scope',
      'user',
      '--home',
      home,
      '--host',
      'claude',
    ]
    expect(run(cwd, ...args, '--dry-run').stdout).toContain('adopt:')
    expect(existsSync(join(installed, '.atlas-skill.json'))).toBe(false)
    expect(run(cwd, ...args).stdout).toContain('adopt:')
    expect(statSync(join(installed, 'SKILL.md')).ino).toBe(original.ino)
    expect(
      readFileSync(join(installed, '.atlas-skill.json'), 'utf8'),
    ).toContain('"source":')
    expect(run(cwd, ...args).stdout).toContain('current:')
  },
)

test('preflights both hosts and preserves unmanaged copies and local edits', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  const existing = join(cwd, '.claude', 'skills', 'review-check')
  mkdirSync(existing, { recursive: true })
  writeFileSync(join(existing, 'SKILL.md'), '# My own work\n')
  const base = [
    'skill',
    'add',
    './review-check',
    '--scope',
    'project',
    '--host',
    'codex',
  ]
  expect(run(cwd, ...base, '--host', 'claude').stderr).toContain(
    'unmanaged skill',
  )
  expect(existsSync(join(cwd, '.agents'))).toBe(false)
  expect(readFileSync(join(existing, 'SKILL.md'), 'utf8')).toBe(
    '# My own work\n',
  )
  expect(run(cwd, ...base).code).toBe(0)
  const installed = join(cwd, '.agents', 'skills', 'review-check', 'SKILL.md')
  writeFileSync(
    join(source, 'SKILL.md'),
    instructions + '\nUpstream improvement.\n',
  )
  expect(run(cwd, ...base).stdout).toContain('update:')
  expect(readFileSync(installed, 'utf8')).toContain('Upstream improvement.')
  writeFileSync(installed, '# Local improvement\n')
  expect(run(cwd, ...base).stderr).toContain('local edits')
  expect(readFileSync(installed, 'utf8')).toBe('# Local improvement\n')
})

test('installs a pack skill while preserving the existing guidance pin', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'add', 'react@1.0.0').code).toBe(0)
  const lockPath = join(cwd, 'atlas.lock.json')
  const lock = readFileSync(lockPath, 'utf8')
  const base = ['--scope', 'project', '--host', 'codex']
  expect(run(cwd, 'skill', 'add', 'core', ...base).stderr).toContain(
    'no skills at the selected version',
  )
  expect(run(cwd, 'skill', 'add', 'react', ...base).code).toBe(0)
  expect(readFileSync(lockPath, 'utf8')).toBe(lock)
  expect(
    existsSync(
      join(cwd, '.agents', 'skills', 'remote-data-ownership', 'SKILL.md'),
    ),
  ).toBe(true)
})

test('installs each bundled worked example with its reference and source provenance', () => {
  const examples = [
    ['react', 'remote-data-ownership', 'pagination.md', 'cancelRefetch: false'],
    [
      'hono-services',
      'hono-endpoint',
      'validated-endpoint.md',
      'satisfies ProjectResponse',
    ],
    ['rails', 'active-storage-uploads', 's3-configuration.md', 'if_none_match'],
    [
      'react-type-based',
      'react-route-slice',
      'route-slice.md',
      'skipPollAttempt',
    ],
  ] as const
  for (const [pack, name, reference, marker] of examples) {
    const cwd = fixture()
    const result = run(
      cwd,
      'skill',
      'add',
      pack,
      '--scope',
      'project',
      '--host',
      'codex',
      '--host',
      'claude',
    )
    expect(result.code).toBe(0)
    for (const host of ['.agents', '.claude']) {
      const installed = join(cwd, host, 'skills', name)
      expect(readFileSync(join(installed, 'SKILL.md'), 'utf8')).toContain(
        `references/${reference}`,
      )
      expect(
        readFileSync(join(installed, 'references', reference), 'utf8'),
      ).toContain(marker)
    }
    const lock = JSON.parse(
      readFileSync(join(cwd, 'atlas.skills.lock.json'), 'utf8'),
    )
    expect(JSON.stringify(lock)).toContain(`atlas:${pack}/skills/${name}`)
  }
})

test('rejects symlinked resources and host directories', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  const outside = fixture()
  writeFileSync(join(outside, 'private.txt'), 'Outside the skill')
  symlinkSync(join(outside, 'private.txt'), join(source, 'linked.txt'), 'file')
  const base = [
    'skill',
    'add',
    './review-check',
    '--scope',
    'project',
    '--host',
    'codex',
  ]
  expect(run(cwd, ...base).stderr).toContain('regular file')
  rmSync(join(source, 'linked.txt'))
  symlinkSync(outside, join(cwd, '.agents'), 'dir')
  expect(run(cwd, ...base).stderr).toContain('uses symlink')
  expect(existsSync(join(outside, 'skills'))).toBe(false)
})

homeTest(
  'refuses a linked skill base that resolves to reserved .agents Markdown',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    localSkill(cwd)
    mkdirSync(join(home, '.agents/shared'), { recursive: true })
    mkdirSync(join(home, '.claude'))
    symlinkSync('../.agents/shared', join(home, '.claude/skills'))
    const result = run(
      cwd,
      'skill',
      'add',
      './review-check',
      '--scope',
      'user',
      '--home',
      home,
      '--host',
      'claude',
    )
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('Refusing reserved destination')
    expect(readdirSync(join(home, '.agents/shared'))).toEqual([])
    expect(existsSync(join(home, '.atlas'))).toBe(false)
  },
)

homeTest('refuses a hard-linked user skill file', () => {
  const cwd = fixture()
  const home = homeFixture()
  localSkill(cwd)
  const add = [
    'skill',
    'add',
    './review-check',
    '--scope',
    'user',
    '--home',
    home,
    '--host',
    'claude',
  ]
  expect(run(cwd, ...add).code).toBe(0)
  const installed = join(home, '.claude/skills/review-check/SKILL.md')
  const other = join(home, 'personal.md')
  linkSync(installed, other)
  const result = run(cwd, ...add)
  expect(result.code).toBe(1)
  expect(result.stderr).toContain('multiple hard links')
  expect(readFileSync(other, 'utf8')).toBe(instructions)
  expect(statSync(installed).nlink).toBe(2)
})

test('enforces the 512-file and 16 MiB bundle limits and restores an at-limit cache', () => {
  const cwd = fixture()
  const source = localSkill(cwd)
  for (let index = 0; index < 510; index++)
    writeFileSync(join(source, `entry-${index}.txt`), '')
  const asset = join(source, 'font.bin')
  const assetBytes = 16 * 1024 * 1024 - Buffer.byteLength(instructions)
  writeFileSync(asset, Buffer.alloc(assetBytes))
  expect(run(cwd, 'init').code).toBe(0)
  const add = ['skill', 'add', './review-check', '--host', 'codex']
  expect(run(cwd, ...add).code).toBe(0)
  const installed = join(cwd, '.agents/skills/review-check')
  rmSync(installed, { recursive: true })
  expect(run(cwd, 'sync', '--offline').code).toBe(0)
  expect(statSync(join(installed, 'font.bin')).size).toBe(assetBytes)
  writeFileSync(asset, Buffer.alloc(assetBytes + 1))
  expect(run(cwd, ...add).stderr).toContain(
    'Skill exceeds 512 files or 16 MiB.',
  )
  writeFileSync(asset, '')
  writeFileSync(join(source, 'one-too-many'), '')
  expect(run(cwd, ...add).stderr).toContain(
    'Skill exceeds 512 files or 16 MiB.',
  )
})

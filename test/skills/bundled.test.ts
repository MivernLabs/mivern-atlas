import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test, homeTest } = homesSupport
const { fixture, homeFixture, run } = skillsSupport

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

homeTest(
  'a personal bundled install inside a project reads the profile pin',
  () => {
    const cwd = fixture()
    const home = homeFixture()
    const scope = ['--scope', 'user', '--home', home]
    expect(run(cwd, 'init').code).toBe(0)
    expect(run(cwd, 'add', 'rails@1.0.0').code).toBe(0)
    expect(run(cwd, 'init', ...scope).code).toBe(0)
    expect(run(cwd, 'add', 'rails@1.1.0', ...scope).code).toBe(0)

    expect(
      run(cwd, 'skill', 'add', 'rails', '--host', 'codex', ...scope).code,
    ).toBe(0)

    expect(
      JSON.parse(readFileSync(join(home, '.atlas/atlas.skills.json'), 'utf8'))
        .skills['active-storage-uploads'].request,
    ).toBe('rails@1.1.0')

    expect(run(cwd, 'skill', 'add', 'rails', '--host', 'codex').code).toBe(0)

    expect(
      JSON.parse(readFileSync(join(cwd, 'atlas.skills.json'), 'utf8')).skills[
        'active-storage-uploads'
      ].request,
    ).toBe('rails@1.0.0')
  },
)

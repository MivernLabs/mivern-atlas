import {
  mkdirSync,
  existsSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  symlinkSync,
} from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { githubFixtureEnvironment } from '../support/child-environment.ts'
import { cliSupport } from '../support/index.ts'

const { cli, fixture, run, removeFixtures } = cliSupport

afterEach(removeFixtures)

test('lists bundled packs before init and marks only the target selections', () => {
  const cwd = fixture()
  const empty = run(cwd, 'packs', '--json')
  expect(empty.code).toBe(0)
  expect(empty.stderr).toBe('')
  expect(readdirSync(cwd)).toEqual([])

  expect(JSON.parse(empty.stdout)).toContainEqual({
    name: 'core',
    version: '1.2.0',
    description: 'Engineering defaults for any language',
    selected: false,
  })

  expect(run(cwd, 'init').code).toBe(0)
  mkdirSync(join(cwd, 'apps'))
  expect(run(cwd, 'add', 'react', '--path', 'apps').code).toBe(0)

  const root = run(cwd, 'packs')
  expect(root.code).toBe(0)
  expect(root.stdout).toContain('core (1.2.0, selected)')
  expect(root.stdout).toContain('react (1.0.0, not selected)')

  const scoped = run(cwd, 'packs', '--path', 'apps', '--json')
  expect(scoped.code).toBe(0)
  const rows = JSON.parse(scoped.stdout)

  expect(
    rows
      .filter(({ selected }: { selected: boolean }) => selected)
      .map(({ name }: { name: string }) => name),
  ).toEqual(['react'])

  expect(rows.map(({ name }: { name: string }) => name)).toEqual(
    rows.map(({ name }: { name: string }) => name).sort(),
  )
})

test('lists the latest local pack version while preserving the selected pin', () => {
  const cwd = fixture()
  const catalog = join(cwd, 'shared-packs')
  const folder = join(catalog, 'review')
  mkdirSync(folder, { recursive: true })
  symlinkSync(catalog, join(cwd, 'catalog'), 'junction')
  writeFileSync(join(folder, '1.0.0.md'), '# Old review')
  writeFileSync(join(folder, '2.0.0.md'), '# Review checklist\n\n## Checks')
  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'source', 'add', 'team', 'catalog').code).toBe(0)
  expect(run(cwd, 'add', 'team/review@1.0.0').code).toBe(0)
  const path = join(cwd, 'atlas.json')
  const before = readFileSync(path, 'utf8')

  const result = run(cwd, 'packs', '--json', '--offline')
  expect(result.code).toBe(0)

  expect(JSON.parse(result.stdout)).toContainEqual({
    name: 'team/review',
    version: '2.0.0',
    description: 'Review checklist',
    selected: true,
  })

  expect(result.stderr).toBe('')
  expect(readFileSync(path, 'utf8')).toBe(before)
})

test('uses only the latest local descriptor description or its sanitized intro', () => {
  const cwd = fixture()

  for (const [name, olderDescription, latestDescription] of [
    ['review', undefined, 'Review checklists and verification steps'],
    ['notes', 'Description of the old notes', undefined],
  ] as const) {
    const folder = join(cwd, 'catalog', name)
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'old.md'), '# Older instructions')

    writeFileSync(
      join(folder, 'rules.md'),
      '# Rules\n\nRead\u200b the \x1b[31mnotes\x1b[0m.\n',
    )

    for (const [version, description, path] of [
      ['1.0.0', olderDescription, 'old.md'],
      ['2.0.0', latestDescription, 'rules.md'],
    ]) {
      writeFileSync(
        join(folder, `${version}.json`),
        JSON.stringify({
          schema: 1,
          name,
          version,
          description,
          resources: [{ kind: 'instructions', path }],
        }),
      )
    }
  }

  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'source', 'add', 'team', 'catalog').code).toBe(0)

  const plain = run(cwd, 'packs', '--no-color')
  const json = run(cwd, 'packs', '--json')

  expect(plain.code).toBe(0)
  expect(json.code).toBe(0)

  for (const [name, description] of [
    ['team/review', 'Review checklists and verification steps'],
    ['team/notes', 'Read the notes.'],
  ]) {
    expect(plain.stdout).toContain(
      `${name} (2.0.0, not selected)\n  ${description}`,
    )

    expect(JSON.parse(json.stdout)).toContainEqual({
      name,
      version: '2.0.0',
      description,
      selected: false,
    })
  }
})

test('skips a malformed descriptor and an unreadable local pack', () => {
  const cwd = fixture()

  for (const [name, descriptor] of [
    ['broken', '{'],
    [
      'missing-rules',
      JSON.stringify({
        schema: 1,
        name: 'missing-rules',
        version: '1.0.0',
        resources: [{ kind: 'instructions', path: 'missing.md' }],
      }),
    ],
    ['valid', undefined],
  ] as const) {
    const folder = join(cwd, 'catalog', name)
    mkdirSync(folder, { recursive: true })

    writeFileSync(
      join(folder, descriptor === undefined ? '1.0.0.md' : '1.0.0.json'),
      descriptor ?? '# Local rules',
    )
  }

  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'source', 'add', 'local', './catalog').code).toBe(0)

  const result = run(cwd, 'packs', '--json')
  expect(result.code).toBe(0)
  expect(result.stderr).toContain('Skipped pack local/broken.')
  expect(result.stderr).toContain('Skipped pack local/missing-rules.')

  expect(
    JSON.parse(result.stdout).filter(({ name }: { name: string }) =>
      name.startsWith('local/'),
    ),
  ).toEqual([
    {
      name: 'local/valid',
      version: '1.0.0',
      description: 'Local rules',
      selected: false,
    },
  ])
})

test('reports the personal manifest when a configured catalog is missing', () => {
  const cwd = fixture()
  const home = fixture()
  const profile = ['--scope', 'user', '--home', home]
  expect(run(cwd, 'init', ...profile).code).toBe(0)

  expect(run(cwd, 'source', 'add', 'team', './missing', ...profile).code).toBe(
    0,
  )

  const result = run(cwd, 'packs', ...profile)
  expect(result.code).toBe(1)

  expect(result.stderr).toContain(
    'Check the source path in ~/.atlas/atlas.json.',
  )
})

test('preserves the whole intro and removes terminal and format controls', () => {
  const cwd = fixture()
  const folder = join(cwd, 'catalog', 'review')
  mkdirSync(folder, { recursive: true })

  writeFileSync(
    join(folder, '1.0.0.md'),
    '# Review\n\nSelect this pack for \x1b[31mre\x07vi\u202Eew\x1b[0m.\nKeep  the next line.\n\n## Rules\nLeave these out.',
  )

  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'source', 'add', 'team', 'catalog').code).toBe(0)
  const result = run(cwd, 'packs', '--json')
  expect(result.code).toBe(0)

  expect(JSON.parse(result.stdout)).toContainEqual({
    name: 'team/review',
    version: '1.0.0',
    description: 'Select this pack for review. Keep the next line.',
    selected: false,
  })

  expect(run(cwd, 'packs').stdout).toContain(
    'Select this pack for review. Keep the next line.',
  )
})

test('rejects a differently cased scope', () => {
  const cwd = fixture()
  mkdirSync(join(cwd, 'web'))
  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'add', 'react', '--path', 'web').code).toBe(0)

  const result = run(cwd, 'packs', '--path', 'WEB', '--json')
  expect(result.code).toBe(1)
  expect(result.stdout).toBe('')

  expect(result.stderr).toContain(
    'Scope "WEB" differs only in case from "web". Use "web".',
  )
})

test('checks local catalog folders before listing earlier GitHub sources', () => {
  const cwd = fixture()
  const mock = fixture()
  const preload = join(mock, 'github.ts')
  const requests = join(mock, 'requests')

  writeFileSync(
    preload,
    `
    import { appendFileSync } from 'node:fs'
    globalThis.fetch = async () => {
      appendFileSync(${JSON.stringify(requests)}, 'fetch')
      return Response.json([])
    }
  `,
  )

  expect(run(cwd, 'init').code).toBe(0)
  const path = join(cwd, 'atlas.json')
  const manifest = JSON.parse(readFileSync(path, 'utf8'))

  manifest.sources = {
    team: { repo: 'example/handbook', ref: 'a'.repeat(40) },
    broken: './does-not-exist',
  }

  writeFileSync(path, JSON.stringify(manifest))

  const result = Bun.spawnSync(
    [process.execPath, '--preload', preload, cli, 'packs'],
    {
      cwd,
      env: githubFixtureEnvironment(fixture()),
    },
  )

  expect(result.exitCode).toBe(1)

  expect(result.stderr.toString()).toContain(
    'Cannot list local pack source "broken".',
  )

  expect(existsSync(requests)).toBe(false)
})

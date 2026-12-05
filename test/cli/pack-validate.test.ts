import { mkdirSync, readdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, test } from 'bun:test'
import { cliSupport, withoutAccess } from '../support/index.ts'
import {
  descriptor,
  instructions,
  run,
  save,
  skill,
  skillText,
} from '../support/pack-validation.ts'

const { fixture, removeFixtures } = cliSupport

afterEach(removeFixtures)

test('accepts the bundled catalog and reports its versions and skills', () => {
  const cwd = fixture()
  const bundled = fileURLToPath(new URL('../../packs/', import.meta.url))
  const result = run(cwd, 'pack', 'validate', bundled, '--json')

  expect(result.code).toBe(0)
  expect(result.stderr).toBe('')

  const report = JSON.parse(result.stdout)

  expect(report.packs.length).toBeGreaterThan(0)
  expect(report.skills.length).toBeGreaterThan(0)
  expect(report.diagnostics).toEqual([])
})

test('defaults to the working directory and ignores Markdown backed by a descriptor', () => {
  const cwd = fixture()

  descriptor(cwd, 'review/1.0.0.json')
  save(cwd, 'review/1.0.0.md', Uint8Array.of(0xff))
  save(cwd, 'review/rules.md', '# Review')
  save(cwd, 'review/skills/review/SKILL.md', skillText)
  save(cwd, 'review/2.0.0.md', '# Legacy pack')

  expect(run(cwd, 'pack', 'validate')).toEqual({
    code: 0,
    stdout: '✓ Validated 2 pack versions and 1 skill in ".".\n',
    stderr: '',
  })

  expect(readdirSync(cwd)).toEqual(['review'])
})

test('reports all independent descriptor, instruction and skill failures across versions', () => {
  const cwd = fixture()

  descriptor(cwd, 'catalog/review/1.0.0.json', {
    description: ' Invalid description',
    resources: [
      instructions('../outside.md'),
      instructions('missing.md'),
      instructions('invalid.md'),
      instructions('INVALID.md'),
      skill('skills/one'),
      skill('skills/two'),
    ],
  })

  descriptor(cwd, 'catalog/review/2.0.0.json', {
    version: '2.0.0',
    resources: [instructions('current.md')],
  })

  descriptor(cwd, 'catalog/another/1.0.0.json', {
    extra: true,
    resources: [instructions('current.md')],
  })

  save(cwd, 'catalog/review/3.0.0.json', '{')
  save(cwd, 'catalog/review/invalid.md', Uint8Array.of(0xff))
  save(cwd, 'catalog/review/current.md', '# Current')
  save(cwd, 'catalog/another/current.md', '# Another')
  save(cwd, 'catalog/review/skills/one/SKILL.md', 'Bad front matter')
  save(cwd, 'catalog/review/skills/one/.atlas-skill.json', '{}')
  save(cwd, 'catalog/review/skills/one/sub/.git/config', '')
  save(cwd, 'catalog/review/skills/two/resource.txt', 'Missing SKILL.md')

  const result = run(cwd, 'pack', 'validate', 'catalog', '--json')

  expect(result.code).toBe(1)
  expect(result.stderr).toBe('')

  expect(JSON.parse(result.stdout)).toEqual({
    catalog: expect.stringContaining('/catalog'),
    warnings: [],
    packs: [
      { path: 'another/1.0.0.json', name: 'another', version: '1.0.0' },
      { path: 'review/1.0.0.json', name: 'review', version: '1.0.0' },
      { path: 'review/2.0.0.json', name: 'review', version: '2.0.0' },
      { path: 'review/3.0.0.json', name: 'review', version: '3.0.0' },
    ],
    skills: ['one', 'two'].map((name) => ({
      descriptor: 'review/1.0.0.json',
      path: `review/skills/${name}`,
      name: null,
    })),
    diagnostics: (
      [
        ['another/1.0.0.json', 'Expected schema 1'],
        ['another/1.0.0.json', 'does not identify another@1.0.0'],
        ['review/1.0.0.json', 'Invalid description'],
        ['review/1.0.0.json', 'Entry 1 needs a safe relative path'],
        ['review/1.0.0.json', 'Duplicate resource path'],
        ['review/missing.md', 'Cannot find the instructions file'],
        ['review/invalid.md', 'not valid UTF-8'],
        ['review/skills/one/.atlas-skill.json', 'Invalid skill resource'],
        ['review/skills/one/sub/.git', 'Invalid skill resource'],
        ['review/skills/one/SKILL.md', 'YAML front matter'],
        ['review/skills/two/SKILL.md', 'missing SKILL.md'],
        ['review/3.0.0.json', 'Expected JSON'],
      ] as const
    ).map(([path, message]) => ({
      path,
      message: expect.stringContaining(message),
      fix: expect.any(String),
    })),
  })

  const human = run(cwd, 'pack', 'validate', 'catalog')

  expect(human.code).toBe(1)
  expect(human.stdout).toBe('')
  expect(human.stderr).toContain('review/skills/two/SKILL.md')
  expect(human.stderr).toContain('Found 12 problems in "catalog".')
})

test.skipIf(process.platform === 'win32')(
  'uses the installer checks for instruction and skill links',
  () => {
    const cwd = fixture()

    descriptor(cwd, 'review/1.0.0.json')
    save(cwd, 'review/inside.md', '# Same pack')
    save(cwd, 'review/skills/review/SKILL.md', skillText)
    save(cwd, 'outside.txt', 'Outside')
    symlinkSync('inside.md', join(cwd, 'review/rules.md'), 'file')

    symlinkSync(
      join(cwd, 'outside.txt'),
      join(cwd, 'review/skills/review/link.txt'),
      'file',
    )

    const result = run(cwd, 'pack', 'validate', '--json')

    expect(result.code).toBe(1)

    expect(JSON.parse(result.stdout).diagnostics).toEqual([
      {
        path: 'review/skills/review/link.txt',
        message: expect.stringContaining('Links are unsupported'),
        fix: expect.any(String),
      },
    ])
  },
)

test('reports a missing catalog and rejects invalid syntax', () => {
  const cwd = fixture()

  for (const args of [
    ['pack'],
    ['pack', 'unknown'],
    ['pack', 'validate', 'one', 'two'],
    ['pack', 'validate', '--scope', 'user'],
    ['pack', 'validate', '--json=yes'],
  ]) {
    const result = run(cwd, ...args)

    expect(result.code).toBe(2)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('atlas pack')
  }

  const missing = run(cwd, 'pack', 'validate', 'absent', '--json')

  expect(missing.code).toBe(1)
  expect(missing.stderr).toBe('')

  expect(JSON.parse(missing.stdout).diagnostics).toEqual([
    { path: '.', message: expect.any(String), fix: expect.any(String) },
  ])

  expect(run(cwd, 'pack', 'validate', '--help').stdout).toContain(
    'atlas pack validate [<dir>]',
  )
})

const noVersions = {
  path: '.',
  message: 'The catalog has no versioned pack files.',
  fix: 'Add a descriptor at <pack>/<version>.json or pass a catalog directory with packs.',
}

test('rejects catalogs with no versioned pack files', () => {
  const cwd = fixture()

  const empty = run(cwd, 'pack', 'validate', '--json')

  expect(empty.code).toBe(1)

  expect(JSON.parse(empty.stdout)).toMatchObject({
    packs: [],
    warnings: [],
    diagnostics: [noVersions],
  })

  save(cwd, 'review/package.json', '{')
  save(cwd, 'review/draft.md', '# Draft')
  save(cwd, '.vscode/1.0.0.json', '{')
  save(cwd, '.vscode/settings.json', '{')
  save(cwd, 'Draft/draft.json', '{')

  const unrelated = run(cwd, 'pack', 'validate', '--json')

  expect(unrelated.code).toBe(1)

  expect(JSON.parse(unrelated.stdout)).toMatchObject({
    packs: [],
    warnings: [],
    diagnostics: [noVersions],
  })
})

test('warns once for a misnamed folder and requires an installable pack version', () => {
  const cwd = fixture()

  save(cwd, 'Other/1.0.0.json', '{')
  save(cwd, 'Other/1.0.0.md', '# Legacy')
  save(cwd, 'Other/2.0.0.md', '# Another version')

  const warned = run(cwd, 'pack', 'validate', '--json')

  expect(warned.code).toBe(1)
  expect(warned.stderr).toBe('')

  expect(JSON.parse(warned.stdout)).toMatchObject({
    packs: [],
    warnings: [
      {
        path: 'Other',
        message: 'Invalid pack folder name.',
        fix: expect.stringContaining('lowercase'),
      },
    ],
    diagnostics: [noVersions],
  })

  const human = run(cwd, 'pack', 'validate')

  expect(human.code).toBe(1)
  expect(human.stderr).toContain('Other  Invalid pack folder name.')
  expect(human.stderr).toContain(noVersions.message)
  expect(human.stdout).toBe('')

  save(cwd, 'review/1.0.0.md', '# Review')

  const valid = run(cwd, 'pack', 'validate')

  expect(valid.code).toBe(0)
  expect(valid.stderr).toContain('Other  Invalid pack folder name.')
  expect(valid.stdout).toContain('Validated 1 pack version')
})

test.skipIf(process.getuid?.() === 0)(
  'reports an unreadable catalog root with a path and readable advice',
  () => {
    const cwd = fixture()

    mkdirSync(join(cwd, 'catalog'))

    const result = withoutAccess(join(cwd, 'catalog'), () =>
      run(cwd, 'pack', 'validate', 'catalog', '--json'),
    )

    expect(result.code).toBe(1)

    expect(JSON.parse(result.stdout).diagnostics).toEqual([
      {
        path: '.',
        message: expect.stringContaining(
          'Give your account read and search access',
        ),
        fix: expect.any(String),
      },
    ])
  },
)

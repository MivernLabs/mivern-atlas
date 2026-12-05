import { mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, test } from 'bun:test'
import { childEnvironment, cliSupport } from '../support/index.ts'

const { cli, fixture, removeFixtures } = cliSupport
const instructions = (path: string) => ({ kind: 'instructions', path })
const skill = (path: string) => ({ kind: 'skill', path })
const skillText = '---\nname: review\ndescription: Review changes.\n---\n'

afterEach(removeFixtures)

function save(cwd: string, path: string, contents: string | Uint8Array): void {
  const file = join(cwd, path)

  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, contents)
}

function descriptor(cwd: string, path: string, fields: object = {}): void {
  save(
    cwd,
    path,
    JSON.stringify({
      schema: 1,
      name: 'review',
      version: '1.0.0',
      resources: [instructions('rules.md'), skill('skills/review')],
      ...fields,
    }),
  )
}

function run(cwd: string, ...args: string[]) {
  const home = fixture()

  const result = Bun.spawnSync([process.execPath, cli, ...args], {
    cwd,
    env: childEnvironment({
      HOME: home,
      USERPROFILE: home,
      NO_COLOR: '1',
      TERM: 'xterm-256color',
    }),
  })

  expect(readdirSync(home)).not.toContain('.atlas')

  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  }
}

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

test('reports a missing, empty or misnamed catalog and rejects invalid syntax', () => {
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

  for (const path of ['absent', '.']) {
    const result = run(cwd, 'pack', 'validate', path, '--json')

    expect(result.code).toBe(1)
    expect(result.stderr).toBe('')

    expect(JSON.parse(result.stdout).diagnostics).toEqual([
      { path: '.', message: expect.any(String), fix: expect.any(String) },
    ])
  }

  descriptor(cwd, 'Review/draft.json', {
    resources: [instructions('rules.md')],
  })

  save(cwd, 'Review/rules.md', '# Rules')
  const result = run(cwd, 'pack', 'validate')

  expect(result.code).toBe(1)
  expect(result.stderr).toContain('Review/draft.json')

  expect(run(cwd, 'pack', 'validate', '--help').stdout).toContain(
    'atlas pack validate [<dir>]',
  )
})

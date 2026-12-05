import { afterEach, expect, test } from 'bun:test'
import { cliSupport } from '../support/index.ts'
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

function registerCatalog(cwd: string): void {
  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'source', 'add', 'team', './catalog').code).toBe(0)
}

test('rejects reserved section markers in descriptor instructions and legacy packs', () => {
  const cwd = fixture()

  descriptor(cwd, 'catalog/review/1.0.0.json', {
    resources: [instructions('one.md'), instructions('two.md')],
  })

  save(cwd, 'catalog/review/one.md', '  <!-- atlas:begin sha256=abc -->')
  save(cwd, 'catalog/review/two.md', '# Rules\n<!-- atlas:end -->')
  save(cwd, 'catalog/legacy/1.0.0.md', '<!-- atlas:end -->')

  const result = run(cwd, 'pack', 'validate', 'catalog', '--json')

  expect(result.code).toBe(1)

  expect(JSON.parse(result.stdout).diagnostics).toEqual(
    ['legacy/1.0.0.md', 'review/one.md', 'review/two.md'].map((path) => ({
      path,
      message: expect.stringContaining('reserved Atlas section markers'),
      fix: expect.any(String),
    })),
  )

  registerCatalog(cwd)

  for (const request of ['team/review@1.0.0', 'team/legacy@1.0.0']) {
    const install = run(cwd, 'add', request)

    expect(install.code).toBe(result.code)
    expect(install.stderr).toContain('reserved Atlas section markers')
  }
})

test('checks the normalized combined UTF-8 bytes and the cache newline', () => {
  const cwd = fixture()
  const half = 'é'.repeat(2 * 1024 * 1024)

  descriptor(cwd, 'catalog/review/1.0.0.json', {
    resources: [instructions('one.md'), instructions('two.md')],
  })

  save(cwd, 'catalog/review/one.md', half)
  save(cwd, 'catalog/review/two.md', half)
  save(cwd, 'catalog/legacy/1.0.0.md', half + half)

  save(
    cwd,
    'catalog/legacy/2.0.0.md',
    half + half.slice(1) + 'x' + ' '.repeat(20),
  )

  const result = run(cwd, 'pack', 'validate', 'catalog', '--json')

  expect(result.code).toBe(1)

  expect(JSON.parse(result.stdout).diagnostics).toEqual(
    ['legacy/1.0.0.md', 'review/1.0.0.json'].map((path) => ({
      path,
      message: expect.stringContaining('larger than 8388608 bytes'),
      fix: expect.any(String),
    })),
  )

  registerCatalog(cwd)

  for (const request of ['team/review@1.0.0', 'team/legacy@1.0.0']) {
    const install = run(cwd, 'add', request)

    expect(install.code).toBe(result.code)
    expect(install.stderr).toContain('larger than 8388608 bytes')
  }
})

test('reports each oversized skill once at the folder and continues with its other checks', () => {
  const cwd = fixture()
  const root = 'review/skills'

  descriptor(cwd, 'review/1.0.0.json', {
    resources: [skill('skills/many'), skill('skills/large')],
  })

  for (const name of ['many', 'large']) {
    save(cwd, `${root}/${name}/SKILL.md`, skillText)
  }

  for (let index = 0; index < 515; index++) {
    save(cwd, `${root}/many/file-${index}.txt`, '')
  }

  const large = new Uint8Array(16 * 1024 * 1024)

  save(cwd, `${root}/large/one.txt`, large)
  save(cwd, `${root}/large/two.txt`, large)
  save(cwd, `${root}/large/z/.git/resource.txt`, '')

  const result = run(cwd, 'pack', 'validate', '--json')

  expect(result.code).toBe(1)

  expect(JSON.parse(result.stdout).diagnostics).toEqual([
    {
      path: `${root}/many`,
      message: 'Skill exceeds 512 files or 16 MiB.',
      fix: 'Reduce the skill to at most 512 files and 16 MiB.',
    },
    {
      path: `${root}/large`,
      message: 'Skill exceeds 512 files or 16 MiB.',
      fix: 'Reduce the skill to at most 512 files and 16 MiB.',
    },
    {
      path: `${root}/large/z/.git`,
      message: expect.stringContaining('Invalid skill resource'),
      fix: expect.any(String),
    },
  ])
})

test('names duplicate skill folders once in validation and in skill add', () => {
  const cwd = fixture()

  descriptor(cwd, 'catalog/review/1.0.0.json', {
    resources: [skill('skills/a/same'), skill('skills/b/same')],
  })

  for (const folder of ['a', 'b']) {
    save(cwd, `catalog/review/skills/${folder}/same/SKILL.md`, skillText)
  }

  const message =
    'Skill folders "skills/a/same", "skills/b/same" share a folder name.'

  const validated = run(cwd, 'pack', 'validate', 'catalog', '--json')

  expect(validated.code).toBe(1)

  expect(JSON.parse(validated.stdout).diagnostics).toEqual([
    {
      path: 'review/1.0.0.json',
      message: expect.stringContaining(message),
      fix: expect.stringContaining('Rename'),
    },
  ])

  expect(run(cwd, 'init').code).toBe(0)
  expect(run(cwd, 'source', 'add', 'team', './catalog').code).toBe(0)

  const install = run(
    cwd,
    'skill',
    'add',
    'team/review@1.0.0',
    '--name',
    'same',
    '--host',
    'codex',
  )

  expect(install.code).toBe(1)
  expect(install.stderr).toContain(message)
})

test('validation, pack add and skill add accept the same catalog with stray JSON', () => {
  const cwd = fixture()

  descriptor(cwd, 'catalog/review/1.0.0.json')
  save(cwd, 'catalog/review/rules.md', '# Review rules')
  save(cwd, 'catalog/review/skills/review/SKILL.md', skillText)
  save(cwd, 'catalog/review/package.json', 'not a descriptor')
  save(cwd, 'catalog/.vscode/settings.json', 'not a descriptor')

  const validation = run(cwd, 'pack', 'validate', 'catalog', '--json')

  expect(validation.code).toBe(0)

  expect(JSON.parse(validation.stdout)).toMatchObject({
    diagnostics: [],
    warnings: [],
    packs: [{ name: 'review', version: '1.0.0' }],
    skills: [{ name: 'review' }],
  })

  registerCatalog(cwd)

  expect(run(cwd, 'add', 'team/review@1.0.0').code).toBe(validation.code)

  expect(
    run(cwd, 'skill', 'add', 'team/review@1.0.0', '--host', 'codex').code,
  ).toBe(validation.code)
})

test('validation and skill add report the same descriptor identity mismatch', () => {
  const cwd = fixture()

  descriptor(cwd, 'catalog/review/1.0.0.json', {
    name: 'another',
    resources: [skill('skills/review')],
  })

  save(cwd, 'catalog/review/skills/review/SKILL.md', skillText)

  const validation = run(cwd, 'pack', 'validate', 'catalog', '--json')
  const message = 'Descriptor review/1.0.0.json does not identify review@1.0.0.'

  expect(validation.code).toBe(1)

  expect(JSON.parse(validation.stdout).diagnostics).toEqual([
    { path: 'review/1.0.0.json', message, fix: expect.any(String) },
  ])

  registerCatalog(cwd)

  const install = run(
    cwd,
    'skill',
    'add',
    'team/review@1.0.0',
    '--host',
    'codex',
  )

  expect(install.code).toBe(validation.code)
  expect(install.stderr).toContain(message)
})

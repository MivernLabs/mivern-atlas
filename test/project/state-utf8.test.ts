import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect } from 'bun:test'
import { pathValue, portablePath } from '../../src/files/index.ts'
import { createProject } from '../../src/project/index.ts'
import { readLock } from '../../src/project/lockfile.ts'
import { readScopeReceipts } from '../../src/project/scopes/receipts.ts'
import { SkillState } from '../../src/skills/state/index.ts'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { directory, test } = homesSupport
const digest = 'a'.repeat(64)

function corrupt(path: string, value: unknown) {
  const bytes = Buffer.from(JSON.stringify(value))
  const marker = bytes.indexOf('!')
  expect(marker).toBeGreaterThan(-1)
  bytes[marker] = 0xff
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, bytes)
}

test.each([
  ['atlas.skills.json', { request: './ab!cd', hosts: ['codex'] }],
  [
    'atlas.skills.lock.json',
    { source: './ab!cd', sha256: digest, cache: digest, selection: digest },
  ],
  [
    '.atlas/skill-installs.json',
    [
      {
        requested: 'skills/test',
        destination: 'skills/test',
        identity: 'ab!cd',
      },
    ],
  ],
] as const)('names the invalid skill state in %s', (relativePath, entry) => {
  const cwd = directory('atlas-project-')
  const path = join(cwd, relativePath)
  corrupt(path, { schema: 1, skills: { test: entry } })
  const state = new SkillState(pathValue(cwd), 'project')

  expect(() => state.read()).toThrow(`${portablePath(path)} is not valid JSON.`)
})

test('names invalid scope ownership records', () => {
  const path = join(directory('atlas-project-'), '.atlas/scope-installs.json')

  corrupt(path, {
    'web/AGENTS.md': { identity: digest, created: true, extra: 'ab!cd' },
  })

  expect(() => {
    try {
      readScopeReceipts(path)
    } catch (error) {
      expect(error).toMatchObject({ cause: expect.any(TypeError) })

      throw error
    }
  }).toThrow(`Invalid scope ownership records in ${portablePath(path)}.`)
})

test.each([
  ['empty', ''],
  ['BOM-prefixed', '\uFEFF{}'],
  ['truncated', '{"web":'],
])('sync names %s scope ownership records', (_, text) => {
  const cwd = skillsSupport.fixture()
  const { run } = skillsSupport
  expect(run(cwd, 'init').code).toBe(0)
  mkdirSync(join(cwd, 'web'))
  expect(run(cwd, 'add', 'core', '--path', 'web').code).toBe(0)
  const path = join(cwd, '.atlas/scope-installs.json')
  writeFileSync(path, text)

  const result = run(cwd, 'sync')

  expect(result.code).toBe(1)

  expect(result.stderr).toContain(
    `Invalid scope ownership records in ${portablePath(path)}.`,
  )

  expect(result.stderr).not.toContain('Report this error')
})

test('sync and doctor name a project rule saved as Latin-1', () => {
  const cwd = skillsSupport.fixture()
  const { run } = skillsSupport
  expect(run(cwd, 'init').code).toBe(0)

  const path = join(cwd, '.atlas/rules/project.md')
  writeFileSync(path, Buffer.from('# Café\n', 'latin1'))
  const message = `Cannot read ${portablePath(path)}. It is not valid UTF-8. Save it as UTF-8, then rerun the command.`

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  expect(sync.stderr.trimEnd().replace(/^\S+ /, '')).toBe(message)

  const doctor = run(cwd, 'doctor', '--json')
  expect(doctor.code).toBe(1)

  expect(JSON.parse(doctor.stdout)).toContainEqual({
    ok: false,
    level: 'fail',
    file: '.atlas/rules',
    message,
  })
})

test('sync preserves a Latin-1 ignore comment and appends the missing entry', () => {
  const cwd = skillsSupport.fixture()
  const { run } = skillsSupport
  expect(run(cwd, 'init').code).toBe(0)
  const path = join(cwd, '.atlas/.gitignore')
  const generated = readFileSync(path, 'utf8')
  const entry = '/skill-installs.json\n'
  const authored = Buffer.from('# Café\r\n', 'latin1')

  const original = Buffer.concat([
    authored,
    Buffer.from(generated.replace(entry, '')),
  ])

  writeFileSync(path, original)

  const result = run(cwd, 'sync')

  expect(result.code).toBe(0)

  expect(readFileSync(path)).toEqual(
    Buffer.concat([original, Buffer.from(entry)]),
  )
})

test('gives the usual repair step for an invalid guidance lock', () => {
  const context = createProject(directory('atlas-project-'))

  corrupt(context.lockfile, {
    schema: 1,
    packs: { core: { source: 'ab!cd', version: '1.0.0', sha256: digest } },
  })

  expect(() => readLock(context)).toThrow(
    'atlas.lock.json is not valid JSON. Restore it from version control or remove it and run atlas sync to resolve the pins again.',
  )
})

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect } from 'bun:test'
import { portablePath } from '../../src/files/index.ts'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture, homeFixture, run, success } = skillsSupport

const instructions = '# Café\n\nRéviser les changements.\n'

const descriptor = JSON.stringify({
  schema: 1,
  name: 'review',
  version: '1.0.0',
  description: 'Réviser les changements.',
  resources: [{ kind: 'instructions', path: 'rules.md' }],
})

function encodingError(path: string) {
  return `Cannot read ${portablePath(path)}. It is not valid UTF-8. Save it as UTF-8, then rerun the command.`
}

test.each([
  ['project', '1.0.0.md'],
  ['project', '1.0.0.json'],
  ['project', 'rules.md'],
  ['user', '1.0.0.md'],
  ['user', '1.0.0.json'],
  ['user', 'rules.md'],
] as const)(
  '%s commands reject a Latin-1 local pack file %s',
  (scope, file) => {
    const cwd = fixture()
    const root = scope === 'user' ? homeFixture() : cwd
    const flags = scope === 'user' ? ['--scope', 'user', '--home', root] : []

    const guidance = join(
      root,
      scope === 'user' ? '.codex/AGENTS.md' : 'AGENTS.md',
    )

    const catalog = join(root, '.atlas/catalog')
    const pack = join(catalog, 'review')
    const path = join(pack, file)
    const valid = file === '1.0.0.json' ? descriptor : instructions
    const invalid = Buffer.from(valid, 'latin1')
    const message = encodingError(path)

    if (scope === 'user') mkdirSync(dirname(guidance))

    success(cwd, 'init', ...flags)
    mkdirSync(pack, { recursive: true })

    if (file !== '1.0.0.md') {
      writeFileSync(join(pack, '1.0.0.json'), descriptor)
      writeFileSync(join(pack, 'rules.md'), instructions)
    }

    const source = scope === 'user' ? catalog : './.atlas/catalog'
    success(cwd, 'source', 'add', 'team', source, ...flags)
    writeFileSync(path, invalid)

    const initial = readFileSync(guidance)
    const add = run(cwd, 'add', 'team/review', ...flags)
    expect(add.stderr).toContain(message)
    expect(add.code).toBe(1)
    expect(readFileSync(guidance)).toEqual(initial)

    const list = run(cwd, 'packs', '--json', ...flags)
    expect(list.code).toBe(0)
    expect(list.stderr).toContain(`Skipped pack team/review. ${message}`)

    writeFileSync(path, valid)
    success(cwd, 'add', 'team/review', ...flags)
    const installed = readFileSync(guidance)
    expect(installed.toString()).toContain(instructions.trim())
    writeFileSync(path, invalid)

    const update = run(cwd, 'update', 'team/review', ...flags)
    expect(update.stderr).toContain(message)
    expect(update.code).toBe(1)

    const sync = run(cwd, 'sync', ...flags)
    expect(sync.stderr.trimEnd().replace(/^\S+ /, '')).toBe(message)
    expect(sync.code).toBe(1)

    const doctor = run(cwd, 'doctor', '--json', ...flags)
    expect(doctor.code).toBe(1)

    expect(JSON.parse(doctor.stdout)).toContainEqual(
      expect.objectContaining({ level: 'fail', message }),
    )

    expect(readFileSync(guidance)).toEqual(installed)
  },
)

test('removes and re-adds a local pack pinned by the earlier loose decoder', () => {
  const cwd = fixture()
  const pack = join(cwd, 'catalog/review')
  const path = join(pack, '1.0.0.md')
  const guidance = join(cwd, 'AGENTS.md')
  const latin1 = Buffer.from(instructions, 'latin1')

  success(cwd, 'init')
  mkdirSync(pack, { recursive: true })
  success(cwd, 'source', 'add', 'team', './catalog')

  // Produce the same pin and guidance that Atlas 0.3.0 wrote for these bytes.
  const decoded = latin1.toString('utf8')
  writeFileSync(path, decoded)
  success(cwd, 'add', 'team/review')
  expect(readFileSync(guidance, 'utf8')).toContain(decoded.trim())
  writeFileSync(path, latin1)

  const invalid = run(cwd, 'update', 'team/review')
  expect(invalid.stderr).toContain(encodingError(path))
  expect(invalid.code).toBe(1)

  writeFileSync(path, instructions)

  const changed = run(cwd, 'update', 'team/review')
  expect(changed.stderr).toContain('Local pack team/review@1.0.0 changed.')
  expect(changed.code).toBe(1)

  writeFileSync(join(pack, '1.0.1.md'), instructions)

  const newer = run(cwd, 'update', 'team/review')
  expect(newer.stderr).toContain('Local pack team/review@1.0.0 changed.')
  expect(newer.code).toBe(1)

  success(cwd, 'remove', 'team/review')
  success(cwd, 'add', 'team/review')
  success(cwd, 'sync')
  success(cwd, 'doctor', '--json')

  const rendered = readFileSync(guidance, 'utf8')
  expect(rendered).toContain('team/review@1.0.1')
  expect(rendered).toContain(instructions.trim())
  expect(rendered).not.toContain('�')
})

test('adding a descriptor by path rejects Latin-1 in that descriptor', () => {
  const cwd = fixture()
  const pack = join(cwd, 'catalog/review')
  const path = join(pack, '1.0.0.json')

  success(cwd, 'init')
  mkdirSync(pack, { recursive: true })
  writeFileSync(path, Buffer.from(descriptor, 'latin1'))
  writeFileSync(join(pack, 'rules.md'), instructions)

  const add = run(cwd, 'add', './catalog/review/1.0.0.json')
  expect(add.stderr).toContain(encodingError(path))
  expect(add.code).toBe(1)
})

test('adding a specific pack skill rejects Latin-1 in its descriptor', () => {
  const cwd = fixture()
  const catalog = join(cwd, 'catalog')
  const pack = join(catalog, 'review')
  const path = join(pack, '1.0.0.json')

  success(cwd, 'init')
  mkdirSync(pack, { recursive: true })
  success(cwd, 'source', 'add', 'team', './catalog')

  writeFileSync(
    path,
    Buffer.from(
      JSON.stringify({
        ...JSON.parse(descriptor),
        resources: [{ kind: 'skill', path: 'review-check' }],
      }),
      'latin1',
    ),
  )

  skillsSupport.localSkill(pack)

  const add = run(cwd, 'skill', 'add', 'team/review@1.0.0', '--host', 'codex')
  expect(add.stderr).toContain(encodingError(path))
  expect(add.code).toBe(1)
})

test.each([
  ['legacy Markdown', '1.0.0.md'],
  ['descriptor resource', 'rules.md'],
] as const)(
  '%s accepts a BOM, multibyte UTF-8 and an empty file',
  (_, file) => {
    const cwd = fixture()
    const catalog = join(cwd, 'catalog')
    const pack = join(catalog, 'review')

    success(cwd, 'init')
    mkdirSync(pack, { recursive: true })
    success(cwd, 'source', 'add', 'team', './catalog')

    if (file === 'rules.md') writeFileSync(join(pack, '1.0.0.json'), descriptor)

    writeFileSync(join(pack, file), '\uFEFF' + instructions)
    success(cwd, 'add', 'team/review')

    const guidance = join(cwd, 'AGENTS.md')
    expect(readFileSync(guidance, 'utf8')).toContain(instructions.trim())

    success(cwd, 'remove', 'team/review')
    writeFileSync(join(pack, file), '')
    success(cwd, 'add', 'team/review')
    expect(readFileSync(guidance, 'utf8')).not.toContain(instructions.trim())
    success(cwd, 'sync')
    success(cwd, 'doctor', '--json')
  },
)

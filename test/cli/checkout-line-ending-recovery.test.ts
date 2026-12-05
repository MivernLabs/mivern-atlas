import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
  symlinkSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { pathValue } from '../../src/files/index.ts'
import { gitWorkTree } from '../../src/git/index.ts'
import { skillLineEndingMismatch } from '../../src/skills/checkout-line-endings.ts'
import { digest } from '../../src/skills/resources.ts'
import { renderLine } from '../../src/output/index.ts'
import { checkoutCommands } from '../support/checkout.ts'
import { fixture } from '../support/personal-profile.ts'
import { test } from '../support/homes.ts'

const skill =
  '---\nname: checkout\ndescription: Fixture.\n---\n\nPinned contents.\n'

test('init writes attributes outside Git and recognizes the legacy manifest', () => {
  const root = fixture()
  const { success } = checkoutCommands()
  mkdirSync(join(root, '.atlas'))
  writeFileSync(join(root, '.atlas/atlas.json'), '{"schema":1,"packs":{}}\n')

  success(root, 'init')
  expect(existsSync(join(root, '.git'))).toBe(false)
  expect(existsSync(join(root, '.atlas/.gitignore'))).toBe(true)
  const attributes = readFileSync(join(root, '.gitattributes'), 'utf8')
  expect(attributes).toContain('/.atlas/atlas.json -text\n')
  expect(attributes).not.toContain('\n/atlas.json -text\n')
})

test('sync refuses an edited managed section in CRLF guidance', () => {
  const root = fixture()
  const { run, success } = checkoutCommands()
  success(root, 'init')
  const path = join(root, 'AGENTS.md')

  const edited = readFileSync(path, 'utf8')
    .replace('Core', 'Kore')
    .replaceAll('\n', '\r\n')

  writeFileSync(path, edited)

  const refused = run(root, 'sync')
  expect(refused.code).toBe(1)
  expect(refused.output).toMatch(/edit|changed/)
  expect(refused.output).not.toContain('unchanged')
  expect(readFileSync(path, 'utf8')).toBe(edited)
})

test('copy planning explains CRLF-only mismatches but still refuses actual edits', () => {
  const root = fixture()
  const { run, success, commit } = checkoutCommands()
  success(root, 'init')
  mkdirSync(join(root, 'skills/source'), { recursive: true })
  writeFileSync(join(root, 'skills/source/SKILL.md'), skill)
  success(root, 'skill', 'add', './skills/source', '--host', 'codex')
  success(root, 'init')
  commit(root)

  const copy = join(root, '.agents/skills/checkout/SKILL.md')

  const commands = [
    ['sync', '--offline'],
    ['doctor'],
    ['skill', 'update', 'checkout'],
  ]

  const crlf = skill.replaceAll('\n', '\r\n')
  writeFileSync(copy, crlf)

  for (const args of commands) {
    const result = run(root, ...args)
    expect(result.code).toBe(1)

    expect(result.output).toContain(
      'Skill "checkout" differs from its lock only in line endings.',
    )

    expect(result.output).toContain('/.agents/skills/checkout/** -text')
    expect(result.output).not.toContain('has local edits')
  }

  writeFileSync(copy, crlf.replace('Pinned contents.', 'Real edit.'))

  for (const args of commands) {
    const result = run(root, ...args)
    expect(result.code).toBe(1)
    expect(result.output).toContain('has local edits')
    expect(result.output).not.toContain('only in line endings')
  }
})

test('Git work tree lookup preserves an alias even when Git reports the physical root', () => {
  const root = fixture()
  const alias = join(fixture(), 'RUNNER~1')
  const cwd = join(alias, 'Nested Folder', 'source')
  const { git } = checkoutCommands()
  git(root, 'init', '--quiet')
  mkdirSync(join(root, 'Nested Folder', 'source'), { recursive: true })
  symlinkSync(root, alias, process.platform === 'win32' ? 'junction' : 'dir')

  expect(git(cwd, 'rev-parse', '--show-toplevel').trim()).not.toContain(
    'RUNNER~1',
  )

  const result = gitWorkTree(cwd, (args) => {
    expect(args).toEqual(['rev-parse', '--show-prefix'])

    return Buffer.from(git(cwd, ...args))
  })

  expect(result).toBe(alias)
})

test('a root skill restore names pinned files and preserves tracked attributes and unrelated edits', () => {
  const root = fixture()
  const clone = fixture()
  const commands = checkoutCommands()
  const original = '# Tracked attributes\n'
  writeFileSync(join(root, '.gitattributes'), original)
  writeFileSync(join(root, 'SKILL.md'), skill)
  writeFileSync(join(root, 'unrelated.txt'), 'Tracked\n')
  commands.commit(root)
  commands.clone(root, clone)

  const files = [
    { path: 'SKILL.md', bytes: Buffer.from(skill), executable: false },
    { path: '.gitattributes', bytes: Buffer.from(original), executable: false },
  ]

  const pin = digest(files)
  const rootPath = pathValue(clone)

  const error = skillLineEndingMismatch({
    name: 'checkout',
    root: rootPath,
    scope: 'project',
    folder: clone,
    files: files.map((file) => ({
      ...file,
      bytes: readFileSync(join(clone, file.path)),
    })),
    pinned: pin,
  })

  const steps = error?.next.map((step) =>
    typeof step === 'string' ? step : renderLine(step),
  )

  expect(steps).toContain('/SKILL.md -text')
  const restore = steps?.find((step) => step.startsWith('git '))

  expect(restore).toMatch(
    /^git --literal-pathspecs restore --worktree (?:--|'--') SKILL.md$/,
  )

  const attributes = original + '/SKILL.md -text\n'
  writeFileSync(join(clone, '.gitattributes'), attributes)
  writeFileSync(join(clone, 'unrelated.txt'), 'Local edit\n')

  commands.git(
    clone,
    '--literal-pathspecs',
    'restore',
    '--worktree',
    '--',
    'SKILL.md',
  )

  expect(readFileSync(join(clone, 'SKILL.md'), 'utf8')).toBe(skill)
  expect(readFileSync(join(clone, '.gitattributes'), 'utf8')).toBe(attributes)

  expect(readFileSync(join(clone, 'unrelated.txt'), 'utf8')).toBe(
    'Local edit\n',
  )
})

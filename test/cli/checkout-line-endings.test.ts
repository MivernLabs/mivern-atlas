import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { checkoutCommands as commands } from '../support/checkout.ts'
import { fixture } from '../support/personal-profile.ts'
import { test } from '../support/homes.ts'

const skill =
  '---\nname: checkout\ndescription: A local fixture.\n---\n\nPinned contents.\n'

const jsonFiles = [
  'atlas.json',
  'atlas.lock.json',
  'atlas.skills.json',
  'atlas.skills.lock.json',
]

test('sync leaves CRLF state and generated guidance from an existing checkout alone', () => {
  const { git, success, commit, clone } = commands()
  const root = fixture()
  const checkout = fixture()

  success(root, 'init')
  // An older Atlas repository has no attributes for state or source files.
  writeFileSync(join(root, '.gitattributes'), '# Existing repository\n')
  mkdirSync(join(root, 'skills/checkout'), { recursive: true })
  writeFileSync(join(root, 'skills/checkout/SKILL.md'), skill)
  success(root, 'skill', 'add', './skills/checkout', '--host', 'codex')

  // Protect the skill and its installed copy, leaving the JSON and guidance
  // files subject to checkout conversion for this test.
  writeFileSync(
    join(root, '.gitattributes'),
    '/skills/checkout/** -text\n/.agents/skills/** -text\n',
  )

  commit(root)
  clone(root, checkout)

  const files = [...jsonFiles, 'AGENTS.md']

  const before = files.map((file) => {
    const path = join(checkout, file)
    const bytes = readFileSync(path)
    expect(bytes.toString()).toContain('\r\n')

    return { path, bytes, identity: statSync(path, { bigint: true }).ino }
  })

  const output = success(checkout, 'sync')
  expect(output).toMatch(/atlas\.lock\.json\s+unchanged/)
  expect(output).toMatch(/atlas\.json\s+unchanged/)
  expect(output).toMatch(/AGENTS\.md\s+unchanged/)
  expect(git(checkout, 'status', '--porcelain')).toBe('')

  for (const { path, bytes, identity } of before) {
    expect(readFileSync(path)).toEqual(bytes)
    expect(statSync(path, { bigint: true }).ino).toBe(identity)
  }

  success(checkout, 'sync', '--check')
  success(checkout, 'doctor')
  success(checkout, 'skill', 'update', 'checkout')
  expect(git(checkout, 'status', '--porcelain')).toBe('')

  success(checkout, 'add', 'typescript')

  for (const file of ['atlas.json', 'atlas.lock.json', 'AGENTS.md']) {
    const path = join(checkout, file)
    const text = readFileSync(path, 'utf8')
    expect(text).toContain('typescript')
    expect(text).toContain('\r\n')
    expect(text.replaceAll('\r\n', '')).not.toContain('\n')
  }

  // A genuine skill change writes the lock but retains its checkout style.
  writeFileSync(
    join(checkout, 'skills/checkout/SKILL.md'),
    skill + '\nNew content.\n',
  )

  success(checkout, 'skill', 'update', 'checkout')
  const lock = readFileSync(join(checkout, 'atlas.skills.lock.json'), 'utf8')
  expect(lock).toContain('\r\n')
  expect(lock.replaceAll('\r\n', '')).not.toContain('\n')
})

test('project init preserves authored attributes and protects host install folders and pinned custom sources', () => {
  const { git, success, commit, clone } = commands()
  const root = fixture()
  const checkout = fixture()
  const attributes = join(root, '.gitattributes')
  const original = '* text=auto\r\n/atlas.lock.json\tbinary\r\n# Keep this'
  writeFileSync(attributes, original)
  success(root, 'init')

  mkdirSync(join(root, 'custom [team]/checkout'), { recursive: true })
  writeFileSync(join(root, 'custom [team]/checkout/SKILL.md'), skill)

  writeFileSync(
    join(root, 'custom [team]/checkout/data.bin'),
    Buffer.from([0x80, 13, 10, 65, 10]),
  )

  success(root, 'skill', 'add', './custom [team]/checkout', '--host', 'codex')
  success(root, 'init')

  const written = readFileSync(attributes, 'utf8')
  expect(written.startsWith(original + '\r\n')).toBe(true)
  expect(written.match(/\/atlas\.lock\.json\b/g)).toHaveLength(1)
  for (const file of jsonFiles.filter((file) => file !== 'atlas.lock.json'))
    expect(written).toContain(`/${file} -text\r\n`)
  const hosts = ['.agents/skills', '.claude/skills', '.kiro/skills']

  for (const host of hosts) {
    expect(written).toContain(`/${host}/** -text\r\n`)
    mkdirSync(join(root, host), { recursive: true })
    writeFileSync(join(root, host, 'fixture.txt'), 'host fixture\n')
  }

  mkdirSync(join(root, 'src/skills'), { recursive: true })
  writeFileSync(join(root, 'src/skills/index.ts'), 'export {}\n')
  expect(git(root, 'init', '--quiet')).toBe('')

  expect(
    git(root, 'check-attr', 'text', '--', 'src/skills/index.ts'),
  ).toContain(': text: auto')

  expect(written).toContain(
    '"/custom \\[team]/checkout/**"'.replace('\\', '\\\\') + ' -text',
  )

  success(root, 'init')
  expect(readFileSync(attributes, 'utf8')).toBe(written)

  commit(root)

  expect(
    git(root, 'check-attr', 'text', '--', 'custom [team]/checkout/data.bin'),
  ).toContain(': text: unset')

  clone(root, checkout)

  for (const host of hosts)
    expect(readFileSync(join(checkout, host, 'fixture.txt'), 'utf8')).toBe(
      'host fixture\n',
    )

  expect(readFileSync(join(checkout, 'src/skills/index.ts'), 'utf8')).toBe(
    'export {}\r\n',
  )

  expect(
    readFileSync(join(checkout, 'custom [team]/checkout/SKILL.md'), 'utf8'),
  ).toBe(skill)

  expect(
    readFileSync(join(checkout, 'custom [team]/checkout/data.bin')),
  ).toEqual(readFileSync(join(root, 'custom [team]/checkout/data.bin')))

  success(checkout, 'sync', '--offline')
})

test('a Git profile clone diagnoses line endings in sync, doctor and skill commands and restores the pin', () => {
  const root = fixture()
  const home = fixture()
  const nextHome = fixture()
  const protectedHome = fixture()
  const { git, run, success, commit, clone } = commands(home)
  const profile = join(home, '.atlas')
  const checkout = join(nextHome, '.atlas')
  const protectedCheckout = join(protectedHome, '.atlas')
  for (const directory of [home, nextHome, protectedHome])
    mkdirSync(join(directory, '.codex'))

  success(root, 'init', '--scope', 'user', '--home', home)

  const attributes = join(profile, '.gitattributes')
  const initialized = readFileSync(attributes, 'utf8')
  for (const file of jsonFiles)
    expect(initialized).toContain(`/${file} -text\n`)
  expect(initialized.split('\n').filter(Boolean)).toHaveLength(jsonFiles.length)

  const source = join(profile, 'skills/checkout')
  mkdirSync(source, { recursive: true })
  writeFileSync(join(source, 'SKILL.md'), skill)
  const binary = Buffer.from([0, 0x80, 13, 10, 65, 10])
  writeFileSync(join(source, 'data.bin'), binary)

  success(
    root,
    'skill',
    'add',
    source,
    '--host',
    'codex',
    '--scope',
    'user',
    '--home',
    home,
  )

  success(root, 'init', '--scope', 'user', '--home', home)

  expect(readFileSync(attributes, 'utf8')).toContain(
    '/skills/checkout/** -text',
  )

  commit(profile)
  clone(profile, protectedCheckout)

  expect(
    readFileSync(join(protectedCheckout, 'skills/checkout/SKILL.md'), 'utf8'),
  ).toBe(skill)

  success(root, 'sync', '--offline', '--scope', 'user', '--home', protectedHome)

  writeFileSync(attributes, '# Profile from an older Atlas\n')
  commit(profile)
  clone(profile, checkout)

  const checkedOutSkill = join(checkout, 'skills/checkout/SKILL.md')
  const converted = skill.replaceAll('\n', '\r\n')
  expect(readFileSync(checkedOutSkill, 'utf8')).toBe(converted)

  expect(readFileSync(join(checkout, 'skills/checkout/data.bin'))).toEqual(
    binary,
  )

  const flags = ['--scope', 'user', '--home', nextHome]

  for (const args of [
    ['sync', '--offline', '--dry-run'],
    ['doctor'],
    ['skill', 'add', join(checkout, 'skills/checkout'), '--host', 'codex'],
    ['skill', 'update', 'checkout'],
  ]) {
    const result = run(root, ...args, ...flags)
    expect(result.code).toBe(1)

    expect(result.output).toContain(
      'Skill "checkout" differs from its lock only in line endings.',
    )

    expect(result.output).toContain('/skills/checkout/** -text')
    expect(result.output).toContain('From ~/.atlas')

    const refusal = result.output.slice(
      result.output.indexOf('Skill "checkout" differs'),
    )

    expect(refusal).not.toContain(nextHome)
    expect(refusal).not.toContain('Fix the skill, then run')

    expect(result.output).toMatch(
      /--literal-pathspecs restore --worktree (?:--|'--') skills\/checkout/,
    )
  }

  writeFileSync(
    checkedOutSkill,
    converted.replace('Pinned contents.', 'Real edit.'),
  )

  const edited = run(root, 'sync', '--offline', '--dry-run', ...flags)
  expect(edited.code).toBe(1)
  expect(edited.output).toContain('differs from its lock.')
  expect(edited.output).not.toContain('only in line endings')
  writeFileSync(checkedOutSkill, converted)

  const oldAttributes = join(checkout, '.gitattributes')

  expect(readFileSync(oldAttributes, 'utf8')).toBe(
    '# Profile from an older Atlas\r\n',
  )

  expect(readFileSync(checkedOutSkill, 'utf8')).toBe(converted)
  const originalLock = readFileSync(join(checkout, 'atlas.skills.lock.json'))
  writeFileSync(oldAttributes, '/skills/checkout/** -text\n')

  git(
    checkout,
    '--literal-pathspecs',
    'restore',
    '--worktree',
    '--',
    'skills/checkout',
  )

  expect(readFileSync(checkedOutSkill, 'utf8')).toBe(skill)
  success(root, 'sync', '--offline', ...flags)

  expect(readFileSync(join(checkout, 'atlas.skills.lock.json'))).toEqual(
    originalLock,
  )
})

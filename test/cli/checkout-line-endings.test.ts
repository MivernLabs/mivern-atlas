import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { childEnvironment } from '../support/child-environment.ts'
import { cli, fixture } from '../support/personal-profile.ts'
import { test } from '../support/homes.ts'

const skill =
  '---\nname: checkout\ndescription: A local fixture.\n---\n\nPinned contents.\n'

const jsonFiles = [
  'atlas.json',
  'atlas.lock.json',
  'atlas.skills.json',
  'atlas.skills.lock.json',
]

function commands(home = fixture()) {
  const env = childEnvironment({
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: home,
    CODEX_HOME: '',
    COPILOT_HOME: '',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(home, 'gitconfig'),
    NO_COLOR: '1',
    CI: '1',
  })

  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', args, { cwd, env, stdio: 'pipe', encoding: 'utf8' })

  const run = (cwd: string, ...args: string[]) => {
    const result = Bun.spawnSync(
      [process.execPath, cli, ...args, '--no-input'],
      { cwd, env },
    )

    return {
      code: result.exitCode,
      output: result.stdout.toString() + result.stderr.toString(),
    }
  }

  const success = (cwd: string, ...args: string[]) => {
    const result = run(cwd, ...args)
    expect(result).toMatchObject({ ...result, code: 0 })

    return result.output
  }

  const commit = (root: string) => {
    git(root, 'init', '--quiet')
    git(root, 'config', 'core.autocrlf', 'true')
    git(root, 'add', '--all')

    git(
      root,
      '-c',
      'user.name=Atlas Test',
      '-c',
      'user.email=atlas@example.invalid',
      'commit',
      '--quiet',
      '-m',
      'Add fixture',
    )
  }

  const clone = (from: string, to: string) =>
    git(
      from,
      'clone',
      '--quiet',
      '--no-local',
      '--config',
      'core.autocrlf=true',
      '--',
      from,
      to,
    )

  return { run, success, git, commit, clone }
}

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
  writeFileSync(join(root, '.gitattributes'), '**/skills/** -text\n')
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

test('project init preserves authored attributes and protects conventional and pinned custom skill folders', () => {
  const { git, success, commit, clone } = commands()
  const root = fixture()
  const checkout = fixture()
  const attributes = join(root, '.gitattributes')
  const original = '* text=auto\r\n/atlas.lock.json\t-text -diff\r\n# Keep this'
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
  expect(written).toContain('**/skills/** -text\r\n')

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
  expect(initialized).toContain('**/skills/** -text\n')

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
      'The source differs from its lock only in LF and CRLF line endings.',
    )

    expect(result.output).toContain('/skills/checkout/** -text')

    expect(result.output).toMatch(
      /--literal-pathspecs restore --worktree (?:--|'--') skills\/checkout/,
    )
  }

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

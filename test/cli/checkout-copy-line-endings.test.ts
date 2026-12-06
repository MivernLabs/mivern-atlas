import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { expect } from 'bun:test'
import { commandWord, portablePath } from '../../src/files/index.ts'
import { deleteCommand } from '../../src/git/index.ts'
import { checkoutCommands } from '../support/checkout.ts'
import { test } from '../support/homes.ts'
import { fixture, put } from '../support/personal-profile.ts'
import { nestedSource, sourceNote } from '../support/source-routes.ts'

const skill =
  '---\nname: checkout\ndescription: Fixture.\n---\n\nPinned contents.\n'

const crlf = skill.replaceAll('\n', '\r\n')
const headline = 'Skill "checkout" differs from its lock only in line endings.'
const restore = 'Restore the pinned bytes from the original source.'

const gitUnknown =
  'Atlas could not check whether the copy is inside a Git work tree. Atlas prints no delete command.'

const deletePattern = /(?:\brm -r\b|\bRemove-Item\b|Get-Item -LiteralPath)/
const linkType = process.platform === 'win32' ? 'junction' : 'dir'

function projectCopy(options: { adopt?: boolean } = {}) {
  const root = fixture()
  const home = fixture()
  const commands = checkoutCommands(home)
  const source = join(root, 'skills/source/SKILL.md')
  const copy = join(root, '.agents/skills/checkout')
  const file = join(copy, 'SKILL.md')

  commands.success(root, 'init')
  put(source, skill)

  if (options.adopt) put(file, skill)

  commands.success(root, 'skill', 'add', './skills/source', '--host', 'codex')
  writeFileSync(file, crlf)

  return { root, home, source, copy, file, ...commands }
}

function printedDelete(copy: string, root = dirname(copy)): string {
  const expected = deleteCommand(copy, { root })

  if (expected.kind !== 'folder')
    throw new Error(`Unexpected delete advice for ${copy}`)

  return expected.command
}

test('personal sync and doctor give the same delete step and sync reinstalls the pinned bytes', () => {
  const root = fixture()
  const home = join(fixture(), 'custom home')
  const source = join(home, 'source')
  const copy = join(home, '.claude/skills/checkout')
  const file = join(copy, 'SKILL.md')
  const flags = ['--scope', 'user', '--home', home]
  const { run, success } = checkoutCommands(home)

  mkdirSync(join(home, '.claude'), { recursive: true })
  put(join(source, 'SKILL.md'), skill)
  success(root, 'init', ...flags)
  success(root, 'skill', 'add', source, '--host', 'claude', ...flags)
  writeFileSync(file, crlf)
  const command = printedDelete(copy)

  for (const args of [
    ['sync'],
    ['sync', '--dry-run'],
    ['sync', '--check'],
    ['doctor'],
    ['skill', 'add', source, '--host', 'claude'],
    ['skill', 'update', 'checkout'],
  ]) {
    const result = run(root, ...args, ...flags)

    expect(result.code).toBe(1)
    expect(result.output).toContain(headline)

    expect(result.output).toContain(
      'After you delete the copy, sync reinstalls it from the lock.',
    )

    expect(result.output).toContain(
      'Atlas found the difference in the installed copy at ~/.claude/skills/checkout.',
    )

    expect(result.output.split('\n').map((line) => line.trim())).toContain(
      command,
    )

    expect(result.output).toContain(
      `Then run atlas sync --scope user --home ${commandWord(portablePath(home))}.`,
    )

    expect(readFileSync(file, 'utf8')).toBe(crlf)
  }

  const removal = run(
    root,
    'skill',
    'remove',
    'checkout',
    '--dry-run',
    ...flags,
  )

  expect(removal.code).toBe(1)
  expect(removal.output).toContain('has local edits')
  expect(removal.output).not.toMatch(deletePattern)

  rmSync(copy, { recursive: true })
  success(root, 'sync', ...flags)
  expect(readFileSync(file, 'utf8')).toBe(skill)
})

test('multi-skill update and doctor print each copy delete command on its own line', () => {
  const { root, copy, run, success } = projectCopy()
  const second = join(root, '.agents/skills/second')
  const other = skill.replace('name: checkout', 'name: second')
  put(join(root, 'skills/other/SKILL.md'), other)
  success(root, 'skill', 'add', './skills/other', '--host', 'codex')
  writeFileSync(join(second, 'SKILL.md'), other.replaceAll('\n', '\r\n'))

  for (const args of [['skill', 'update', 'checkout', 'second'], ['doctor']]) {
    const result = run(root, ...args)
    const lines = result.output.split('\n').map((line) => line.trim())

    expect(result.code).toBe(1)
    expect(lines).toContain(printedDelete(copy, root))
    expect(lines).toContain(printedDelete(second, root))
  }
})

test.each([
  ['adopted', 'it existed before Atlas adopted it'],
  ['replaced', 'it is not the folder this machine recorded'],
  ['unrecorded', 'this machine has no record that Atlas created it'],
])(
  'sync and doctor print a reason and no delete command for a copy marked %s',
  (provenance, reason) => {
    const { root, copy, run } = projectCopy({ adopt: provenance === 'adopted' })

    if (provenance === 'replaced') {
      const original = join(root, 'original-copy')
      renameSync(copy, original)
      cpSync(original, copy, { recursive: true })
    }

    if (provenance === 'unrecorded')
      rmSync(join(root, '.atlas/skill-installs.json'))

    for (const command of ['sync', 'doctor']) {
      const result = run(root, command)

      expect(result.code).toBe(1)
      expect(result.output).toContain(headline)
      expect(result.output).toContain(reason)
      expect(result.output).not.toMatch(deletePattern)
    }
  },
)

test('sync and doctor refuse a link at the copy path without a delete command', () => {
  const { root, copy, run } = projectCopy()
  const original = join(root, 'original-copy')
  renameSync(copy, original)
  symlinkSync(original, copy, linkType)

  for (const command of ['sync', 'doctor']) {
    const result = run(root, command)
    expect(result.code).toBe(1)

    expect(result.output).toContain(
      'must be a real directory. Replace the link before running Atlas.',
    )

    expect(result.output).not.toMatch(deletePattern)
  }
})

test('sync and doctor withhold the delete command when a recorded copy has a linked parent', () => {
  const root = fixture()
  const home = fixture()
  const source = join(home, 'source')
  const physical = join(home, 'host-skills')
  const flags = ['--scope', 'user', '--home', home]
  const { run, success } = checkoutCommands(home)

  mkdirSync(join(home, '.claude'))
  mkdirSync(physical)
  symlinkSync(physical, join(home, '.claude/skills'), linkType)
  put(join(source, 'SKILL.md'), skill)
  success(root, 'init', ...flags)
  success(root, 'skill', 'add', source, '--host', 'claude', ...flags)
  writeFileSync(join(physical, 'checkout/SKILL.md'), crlf)

  for (const command of ['sync', 'doctor']) {
    const result = run(root, command, ...flags)
    expect(result.code).toBe(1)
    expect(result.output).toContain(headline)
    expect(result.output).toContain("a parent of the copy's folder is a link")
    expect(result.output).not.toMatch(deletePattern)
  }
})

test('sync and doctor keep a copy that holds a selected skill source', () => {
  const { cwd, copy, source } = nestedSource()
  const { run } = checkoutCommands()
  const file = join(copy, 'SKILL.md')
  writeFileSync(file, readFileSync(file, 'utf8').replaceAll('\n', '\r\n'))

  for (const command of ['sync', 'doctor']) {
    const result = run(cwd, command)
    expect(result.code).toBe(1)

    expect(result.output).toContain(
      'differs from its lock only in line endings.',
    )

    expect(result.output).toContain(sourceNote)
    expect(result.output).not.toMatch(deletePattern)
    expect(existsSync(source)).toBe(true)
  }
})

test('skill update keeps a copy that holds a selected source without a pin', () => {
  const { cwd, copy } = nestedSource()
  const { run } = checkoutCommands()
  const lock = join(cwd, 'atlas.skills.lock.json')
  const pins = JSON.parse(readFileSync(lock, 'utf8'))
  delete pins.skills['nested-check']
  writeFileSync(lock, JSON.stringify(pins))
  const file = join(copy, 'SKILL.md')
  writeFileSync(file, readFileSync(file, 'utf8').replaceAll('\n', '\r\n'))

  const result = run(cwd, 'skill', 'update', 'review-check')

  expect(result.code).toBe(1)
  expect(result.output).toContain('differs from its lock only in line endings.')

  expect(result.output).toContain(
    'This folder may hold the source of the selected skill "nested-check". Leave it in place.',
  )

  expect(result.output).not.toMatch(deletePattern)
})

test('a CRLF-only local source outside Git keeps its original advice', () => {
  const { root, source, file, run } = projectCopy()
  writeFileSync(file, skill)
  writeFileSync(source, crlf)
  rmSync(join(root, '.atlas/skill-cache'), { recursive: true })

  const result = run(root, 'sync')
  expect(result.code).toBe(1)
  expect(result.output).toContain(headline)

  expect(result.output).toContain(
    'Atlas found the difference in the source at skills/source.',
  )

  expect(result.output).toMatch(
    /Restore the pinned bytes from the original source\.\n.*Then run atlas sync\./,
  )

  expect(result.output).not.toContain(gitUnknown)
  expect(result.output).not.toMatch(deletePattern)
})

test('tracked copy gets git restore with working Git and no delete command with Git missing', () => {
  const { root, home, file, git, run } = projectCopy()
  git(root, 'init', '--quiet')
  writeFileSync(file, skill)
  git(root, 'add', '-f', '.agents/skills/checkout')
  writeFileSync(file, crlf)

  expect(git(root, 'ls-files', '.agents/skills/checkout')).toContain(
    '.agents/skills/checkout/SKILL.md',
  )

  const tracked = run(root, 'sync')
  expect(tracked.code).toBe(1)
  expect(tracked.output).toContain(headline)

  expect(tracked.output).toMatch(
    /git --literal-pathspecs restore --worktree (?:--|'--') \.agents\/skills\/checkout/,
  )

  expect(tracked.output).not.toMatch(deletePattern)

  const missing = checkoutCommands(home, { PATH: '' }).run(root, 'sync')
  expect(missing.code).toBe(1)
  expect(missing.output).toContain(headline)
  expect(missing.output).toContain(gitUnknown)
  expect(missing.output).toContain(restore)
  expect(missing.output).not.toMatch(deletePattern)
})

test('sync prints no delete command when Git reports a repository error', () => {
  const { root, run } = projectCopy()
  writeFileSync(join(root, '.git'), 'gitdir: missing-git-directory\n')

  const result = run(root, 'sync')
  expect(result.code).toBe(1)
  expect(result.output).toContain(headline)
  expect(result.output).toContain(gitUnknown)
  expect(result.output).toContain(restore)
  expect(result.output).not.toMatch(deletePattern)
})

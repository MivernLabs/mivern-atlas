import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import {
  skill,
  crlf,
  headline,
  deletePattern,
  projectCopy,
} from '../support/checkout-copy.ts'
import { checkoutCommands } from '../support/checkout.ts'
import { test } from '../support/homes.ts'

const restore = 'Restore the pinned bytes from the original source.'

const gitUnknown =
  'Atlas could not check whether the copy is inside a Git work tree. Atlas prints no delete command.'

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

import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, shownPath, skillsSupport } from '../support/index.ts'
import {
  expectNoDeleteAdvice,
  extNote,
  linkChain,
} from '../support/source-routes.ts'

const { test } = homesSupport

const {
  expectNoOutput,
  fixture,
  instructions,
  localSkill,
  success,
  successWithWarnings,
} = skillsSupport

test('an unresolved walk on the skill own route uses uncertain wording and does not hide a definite selected match', () => {
  const ownOnly = fixture()
  localSkill(ownOnly)
  success(ownOnly, 'init')
  success(ownOnly, 'skill', 'add', './review-check', '--host', 'codex')

  const ownCopy = join(ownOnly, '.agents/skills/review-check')
  const ownAside = join(ownOnly, 'review-aside')
  renameSync(join(ownOnly, 'review-check'), ownAside)

  symlinkSync(
    linkChain(ownOnly, 'own-chain', ownAside, 45),
    join(ownOnly, 'review-check'),
    'dir',
  )

  const removedOwn = successWithWarnings(
    ownOnly,
    'skill',
    'remove',
    'review-check',
  )

  expect(removedOwn.stderr).toContain(
    `Kept skill copy at ${shownPath(ownCopy)} because it may be the skill's source folder.`,
  )

  expectNoOutput(removedOwn, "because it is the skill's source folder")
  expectNoDeleteAdvice(removedOwn)
  expect(existsSync(ownCopy)).toBe(true)

  const withDefinite = fixture()
  localSkill(withDefinite)
  success(withDefinite, 'init')
  success(withDefinite, 'skill', 'add', './review-check', '--host', 'codex')

  const sharedCopy = join(withDefinite, '.agents/skills/review-check')
  const nested = join(sharedCopy, 'nested')
  mkdirSync(nested)

  writeFileSync(
    join(nested, 'SKILL.md'),
    instructions.replace('name: review-check', 'name: ext-check'),
  )

  success(
    withDefinite,
    'skill',
    'add',
    './.agents/skills/review-check/nested',
    '--host',
    'codex',
  )

  const aside = join(withDefinite, 'review-aside')
  renameSync(join(withDefinite, 'review-check'), aside)

  symlinkSync(
    linkChain(withDefinite, 'own-chain', aside, 45),
    join(withDefinite, 'review-check'),
    'dir',
  )

  const removedWithDefinite = successWithWarnings(
    withDefinite,
    'skill',
    'remove',
    'review-check',
  )

  expect(removedWithDefinite.stderr).toContain(extNote)
  expectNoOutput(removedWithDefinite, "skill's source folder")
  expectNoDeleteAdvice(removedWithDefinite)
  expect(existsSync(sharedCopy)).toBe(true)
})

test('mixed definite and uncertain selected sources separate holds and may-hold wording', () => {
  const cwd = fixture()
  localSkill(cwd)
  const other = join(cwd, 'other-source')
  mkdirSync(other)

  writeFileSync(
    join(other, 'SKILL.md'),
    instructions.replace('name: review-check', 'name: other-check'),
  )

  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  success(cwd, 'skill', 'add', './other-source', '--host', 'codex')

  const copy = join(cwd, '.agents/skills/review-check')
  const nested = join(copy, 'nested')
  mkdirSync(nested)

  writeFileSync(
    join(nested, 'SKILL.md'),
    instructions.replace('name: review-check', 'name: ext-check'),
  )

  success(
    cwd,
    'skill',
    'add',
    './.agents/skills/review-check/nested',
    '--host',
    'codex',
  )

  const aside = join(cwd, 'other-aside')
  renameSync(other, aside)
  symlinkSync(linkChain(cwd, 'other-chain', aside, 41), other, 'dir')

  const mixedNote =
    'This folder holds the source of the selected skill "ext-check". It may hold the source of the selected skill "other-check". Leave it in place.'

  const removed = successWithWarnings(cwd, 'skill', 'remove', 'review-check')
  expect(removed.stderr).toContain(mixedNote)
  expectNoDeleteAdvice(removed)
  expect(existsSync(copy)).toBe(true)
})

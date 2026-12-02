import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { homesSupport, shownPath, skillsSupport } from '../support/index.ts'

const { test } = homesSupport

const { fixture, installedCopy, instructions, localSkill, run, success } =
  skillsSupport

const add = ['skill', 'add', './review-check', '--host', 'claude']
const content = 'Keep this file.\n'

test('rerunning a blocked add installs the requested new host', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')

  const base = join(cwd, '.claude/skills')
  const copy = join(base, 'review-check')
  const aside = join(cwd, 'file-aside')
  mkdirSync(base, { recursive: true })
  writeFileSync(copy, content)

  const blocked = run(cwd, ...add)
  expect(blocked.code).toBe(1)
  expect(readFileSync(copy, 'utf8')).toBe(content)

  renameSync(copy, aside)
  success(cwd, 'sync')
  expect(existsSync(copy)).toBe(false)

  success(cwd, ...add)
  expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(instructions)
  expect(readFileSync(aside, 'utf8')).toBe(content)

  expect(blocked.stderr).toContain(
    `A file occupies the skill copy path ${shownPath(copy)}. Move the file aside. Then run the command again.`,
  )
})

test('rerunning a blocked add installs the updated source', () => {
  const { cwd, copy } = installedCopy('project')
  const updated = instructions + '\nUpdated source.\n'
  const aside = join(cwd, 'file-aside')
  writeFileSync(join(cwd, 'review-check/SKILL.md'), updated)
  renameSync(copy, join(cwd, 'copy-aside'))
  writeFileSync(copy, content)

  const blocked = run(cwd, ...add)
  expect(blocked.code).toBe(1)
  expect(readFileSync(copy, 'utf8')).toBe(content)

  renameSync(copy, aside)
  success(cwd, 'sync')
  expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(instructions)

  success(cwd, ...add)
  expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(updated)
  expect(readFileSync(aside, 'utf8')).toBe(content)

  expect(blocked.stderr).toContain(
    `A file occupies the recorded skill copy path ${shownPath(copy)}. Move the file aside. Then run the command again.`,
  )
})

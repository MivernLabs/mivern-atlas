import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  homesSupport,
  keptRemovalSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport
const { run, instructions } = skillsSupport
const { why, projectCopy, expectStops, expectRestored } = keptRemovalSupport

// With the recorded route intact, recovery puts the copy back and nothing
// stops.
test('a removal that puts back a copy on its recorded route finishes', () => {
  const { cwd, copy } = projectCopy()
  expectRestored(cwd, [], copy)
  expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual([])
})

test('a removal that puts back a copy behind a new host folder link stops doctor and sync before they write', () => {
  const { cwd, agents, copy } = projectCopy()
  const moved = join(cwd, '.agents-real')
  renameSync(agents, moved)
  symlinkSync(moved, agents, 'dir')
  const guidance = join(cwd, 'AGENTS.md')
  rmSync(guidance)

  expectStops(
    cwd,
    [],
    `Skill destination "${shownPath(copy)}" of an interrupted removal leads through the link ${shownPath(agents)}. ${why} Replace the link with the original folder. Then run atlas sync.`,
  )

  expect(existsSync(guidance)).toBe(false)
  rmSync(agents)
  renameSync(moved, agents)
  expectRestored(cwd, [], copy)
  expect(existsSync(guidance)).toBe(true)
  expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual([])
})

test('a removal that puts back a copy whose path is now a link says to move the link aside', () => {
  const { cwd, copy } = projectCopy()
  const elsewhere = join(cwd, 'elsewhere')
  mkdirSync(elsewhere)
  symlinkSync(elsewhere, copy, 'dir')

  expectStops(
    cwd,
    [],
    `Skill destination "${shownPath(copy)}" of an interrupted removal is now a link. ${why} Move the link aside. Then run atlas sync.`,
  )

  rmSync(copy)
  expectRestored(cwd, [], copy)
})

test('skill remove and skill add stop before they change skill state when the copy they put back sits behind a new link', () => {
  const { cwd, agents, copy } = projectCopy()
  const moved = join(cwd, '.agents-real')
  renameSync(agents, moved)
  symlinkSync(moved, agents, 'dir')
  const manifest = join(cwd, 'atlas.skills.json')
  const selections = readFileSync(manifest)
  const removals = readdirSync(join(cwd, '.atlas/skill-removals'))

  // Recovery plans every record, whatever skill the command loads.
  const other = join(cwd, 'other-check')
  mkdirSync(other)

  writeFileSync(
    join(other, 'SKILL.md'),
    instructions.replace('name: review-check', 'name: other-check'),
  )

  const stop = `Skill destination "${shownPath(copy)}" of an interrupted removal leads through the link ${shownPath(agents)}.`

  for (const command of [
    ['skill', 'remove', 'review-check'],
    ['skill', 'add', './other-check', '--host', 'claude'],
  ]) {
    const result = run(cwd, ...command)
    expect(result.stderr).toContain(stop)
    expect(result.code).toBe(1)
    expect(readFileSync(manifest)).toEqual(selections)
    expect(readdirSync(join(cwd, '.atlas/skill-removals'))).toEqual(removals)
  }

  expect(existsSync(join(cwd, '.claude/skills/other-check'))).toBe(false)
})

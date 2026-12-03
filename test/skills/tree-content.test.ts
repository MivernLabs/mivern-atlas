import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { snapshot, treeContent } from '../../src/skills/transactions/index.ts'
import { homesSupport } from '../support/index.ts'

const { test, directory } = homesSupport

// A previous folder holds the recorded copy only when it holds at least one
// recorded file, also when the journal recorded only the root.
test('treeContent finds no copy in an empty folder for a tree of only the root', () => {
  const root = directory('atlas-tree-')
  const copy = join(root, 'copy')
  mkdirSync(copy)
  const tree = snapshot(copy)
  const previous = join(root, 'previous')
  mkdirSync(previous)

  expect(tree).toHaveLength(1)
  expect(treeContent(previous, tree)).toBe('none')
})

test('treeContent tells the whole recorded copy from part of it and from other files', () => {
  const root = directory('atlas-tree-')
  const copy = join(root, 'copy')
  mkdirSync(copy)
  writeFileSync(join(copy, 'SKILL.md'), 'Skill.\n')
  writeFileSync(join(copy, 'notes.md'), 'Notes.\n')
  const tree = snapshot(copy)
  const previous = join(root, 'previous')
  mkdirSync(previous)

  expect(treeContent(previous, tree)).toBe('none')
  writeFileSync(join(previous, 'SKILL.md'), 'Skill.\n')
  expect(treeContent(previous, tree)).toBe('part')
  writeFileSync(join(previous, 'notes.md'), 'Notes.\n')
  expect(treeContent(previous, tree)).toBe('full')
  writeFileSync(join(previous, 'notes.md'), 'Changed.\n')
  expect(treeContent(previous, tree)).toBe('none')
  expect(treeContent(previous, undefined)).toBe('none')
})

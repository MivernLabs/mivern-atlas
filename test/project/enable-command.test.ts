import { expect, test } from 'bun:test'
import { createProject } from '../../src/project/index.ts'
import {
  enableCommand,
  type StaleSection,
} from '../../src/project/toggles/index.ts'

const base = {
  pack: 'core',
  version: '1.2.0',
  folder: undefined,
  similar: undefined,
}

const missing = (entry: string): StaleSection => ({
  ...base,
  entry,
  reason: 'missing',
})

const project = createProject(process.cwd())

test('names the pack, the options and the heading last', () => {
  expect(enableCommand(project, missing('Tests'))).toBe(
    'atlas rules enable core Tests',
  )

  expect(
    enableCommand(project, {
      ...base,
      entry: { heading: 'Spacing within functions', occurrence: 2 },
      reason: 'out-of-range',
      count: 1,
      folder: 'apps/web',
    }),
  ).toBe(
    "atlas rules enable core --occurrence 2 --path apps/web 'Spacing within functions'",
  )
})

test('puts -- before a heading that starts with a hyphen', () => {
  expect(enableCommand(project, missing('-x flag'))).toBe(
    "atlas rules enable core -- '-x flag'",
  )
})

test('adds the profile flags', () => {
  const profile = createProject(process.cwd(), 'user', '/tmp/home dir')

  expect(enableCommand(profile, missing("It's"))).toBe(
    "atlas rules enable core --scope user --home '/tmp/home dir' 'It'\\''s'",
  )
})

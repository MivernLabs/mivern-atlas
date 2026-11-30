import { join } from 'node:path'
import { expect, test } from 'bun:test'
import { DestinationPlan, UnsafeDestination } from '../../src/files/index.ts'
import { lockSupport, shownPath } from '../support/index.ts'

const marker = '.atlas-skill.json'

const { workspace, removeFixtures } = lockSupport

function planned(root: string, requested: string, destination = requested) {
  const plan = new DestinationPlan(root)
  plan.add(join(root, requested), join(root, destination))

  return plan
}

test.each([
  [
    'an equal path',
    '.agents/skills/review-check',
    '.agents/skills/review-check',
  ],
  [
    'a protected path inside a planned one',
    '.agents/skills',
    '.agents/skills/review-check',
  ],
  [
    'a planned path inside a protected one',
    '.agents/skills/review-check/SKILL.md',
    '.agents/skills/review-check',
  ],
])('refuse throws for %s', (_, plannedPath, protectedPath) => {
  const root = workspace()

  try {
    const plan = planned(root, plannedPath)

    expect(() =>
      plan.refuse({ paths: [join(root, protectedPath)], marker, home: [] }),
    ).toThrow(UnsafeDestination)
  } finally {
    removeFixtures()
  }
})

test('refuse throws when only the requested spelling reaches a protected path', () => {
  const root = workspace()

  try {
    const plan = planned(
      root,
      '.agents/skills/review-check/SKILL.md',
      'other.md',
    )

    expect(() =>
      plan.refuse({
        paths: [join(root, '.agents/skills/review-check')],
        marker,
        home: [],
      }),
    ).toThrow(
      `Destination ${shownPath(join(root, '.agents/skills/review-check/SKILL.md'))} -> ${shownPath(join(root, 'other.md'))} overlaps skill path ${shownPath(join(root, '.agents/skills/review-check'))}.`,
    )
  } finally {
    removeFixtures()
  }
})

test('refuse passes paths that only share a prefix with a protected path', () => {
  const root = workspace()

  try {
    const plan = planned(root, '.agents/skills/review-check-notes.md')

    expect(() =>
      plan.refuse({
        paths: [join(root, '.agents/skills/review-check')],
        marker,
        home: [],
      }),
    ).not.toThrow()
  } finally {
    removeFixtures()
  }
})

// PR #30 skipped a guidance path that was already planned. A guidance path
// equal to a copy must collide, and refuse keeps no protected path, so a
// skill plan added afterwards may still name its own copy.
test('a guidance path equal to a copy always throws, and a later skill plan does not', () => {
  const root = workspace()
  const copy = join(root, '.agents/skills/review-check')

  try {
    const guidance = new DestinationPlan(root)
    guidance.add(copy, copy)

    expect(() => guidance.refuse({ paths: [copy], marker, home: [] })).toThrow(
      UnsafeDestination,
    )

    const skills = new DestinationPlan(root)
    skills.add(join(root, 'AGENTS.md'), join(root, 'AGENTS.md'))
    skills.refuse({ paths: [copy], marker, home: [] })
    expect(() => skills.add(copy, copy)).not.toThrow()
  } finally {
    removeFixtures()
  }
})

import { join } from 'node:path'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { expect, test } from 'bun:test'
import { DestinationPlan, UnsafeDestination } from '../../src/files/index.ts'
import { lockSupport, shownPath, withoutAccess } from '../support/index.ts'

const { workspace, removeFixtures } = lockSupport

const marker = '.atlas-skill.json'
const posixUser = process.platform !== 'win32' && process.getuid?.() !== 0

// A root with a skill copy at copy/, marked as Atlas marks every copy.
function rootWithCopy() {
  const root = workspace()
  const copy = join(root, 'copy')
  mkdirSync(join(copy, 'a/b/c'), { recursive: true })
  writeFileSync(join(copy, marker), '{}\n')

  return { root, copy }
}

function refusal(root: string, planned: string, home: string[] = []) {
  const plan = new DestinationPlan(root)
  plan.add(planned, planned)

  return () => plan.refuse({ paths: [], marker, home })
}

test.each([
  ['the copy itself', ''],
  ['a file in the copy', 'SKILL.md'],
  ['a file two folders down', 'a/b/AGENTS.md'],
  ['a missing file four folders down', 'a/b/c/d/AGENTS.md'],
])('refuse throws for %s', (_, below) => {
  try {
    const { root, copy } = rootWithCopy()

    expect(refusal(root, join(copy, below))).toThrow(
      `lies in skill copy ${shownPath(copy)}, which holds ${marker}.`,
    )
  } finally {
    removeFixtures()
  }
})

test('refuse follows a link into a copy', () => {
  try {
    const { root, copy } = rootWithCopy()
    symlinkSync(join(copy, 'a'), join(root, 'link'), 'dir')

    expect(refusal(root, join(root, 'link/b/AGENTS.md'))).toThrow(
      `lies in skill copy ${shownPath(copy)}`,
    )
  } finally {
    removeFixtures()
  }
})

test('refuse passes a path next to a copy', () => {
  try {
    const { root } = rootWithCopy()
    mkdirSync(join(root, 'copy-notes'))

    expect(refusal(root, join(root, 'copy-notes/AGENTS.md'))).not.toThrow()
    expect(refusal(root, join(root, 'AGENTS.md'))).not.toThrow()
  } finally {
    removeFixtures()
  }
})

// A copy never holds the home, so the search stops below it and never reads
// the folders above it.
test('refuse stops its search below the home', () => {
  try {
    const { root, copy } = rootWithCopy()
    const home = join(copy, 'a')
    const planned = join(home, 'b/AGENTS.md')

    expect(refusal(root, planned, [home])).not.toThrow()

    expect(refusal(root, planned)).toThrow(
      `lies in skill copy ${shownPath(copy)}`,
    )
  } finally {
    removeFixtures()
  }
})

// A folder that Atlas cannot check may hold a copy, so the write stops with
// the path instead of counting it as unmarked.
test.skipIf(!posixUser)(
  'refuse stops on a path below a folder Atlas may not search',
  () => {
    try {
      const root = workspace()
      const locked = join(root, 'locked')
      mkdirSync(join(locked, 'a'), { recursive: true })
      const planned = join(locked, 'a/AGENTS.md')

      withoutAccess(locked, () => {
        expect(refusal(root, planned)).toThrow(UnsafeDestination)

        expect(refusal(root, planned)).toThrow(
          `Atlas cannot check ${shownPath(planned)} for a skill copy (EACCES). Give Atlas access to every folder along that path, then rerun.`,
        )
      })
    } finally {
      removeFixtures()
    }
  },
)

test.skipIf(!posixUser)(
  'refuse stops on a planned folder Atlas may not read',
  () => {
    try {
      const root = workspace()
      const locked = join(root, 'locked')
      mkdirSync(locked)

      withoutAccess(locked, () => {
        expect(refusal(root, locked)).toThrow(
          `Atlas cannot check ${shownPath(locked)} for a skill copy (EACCES).`,
        )
      })
    } finally {
      removeFixtures()
    }
  },
)

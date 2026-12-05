import { join } from 'node:path'
import { cpSync, copyFileSync, existsSync, readFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, skillsSupport } from '../support/index.ts'
import { checkThenApply, put } from '../support/sync-check.ts'

const { test } = homesSupport

const {
  fixture,
  localSkill,
  success,
  interrupt,
  interruptRemoval,
  instructions,
} = skillsSupport

const add = ['skill', 'add', './review-check', '--host', 'codex']
const installed = '.agents/skills/review-check'

function prepareSkill(cwd: string, adopted: boolean): void {
  const source = localSkill(cwd)
  put(cwd, 'review-check/stable.md', 'Unchanged.\n')
  put(cwd, 'review-check/to-edit.md', 'Version one.\n')

  if (adopted) cpSync(source, join(cwd, installed), { recursive: true })

  success(cwd, 'init')
  expect(success(cwd, ...add).stdout).toContain(adopted ? 'adopt:' : 'install:')
}

function editSkill(cwd: string): void {
  put(cwd, 'review-check/SKILL.md', instructions + '\nVersion two.\n')
  put(cwd, 'review-check/to-edit.md', 'Version two.\n')
  put(cwd, 'review-check/zz-new.md', 'Added in version two.\n')
}

function pinUpdatedSkill(cwd: string): void {
  const other = fixture()

  cpSync(join(cwd, 'review-check'), join(other, 'review-check'), {
    recursive: true,
  })

  success(other, 'init')
  success(other, ...add)

  copyFileSync(
    join(other, 'atlas.skills.lock.json'),
    join(cwd, 'atlas.skills.lock.json'),
  )

  cpSync(join(other, '.atlas/skill-cache'), join(cwd, '.atlas/skill-cache'), {
    recursive: true,
  })
}

test('an ordinary skill update lists only files whose bytes change', () => {
  const cwd = fixture()
  prepareSkill(cwd, false)
  editSkill(cwd)
  pinUpdatedSkill(cwd)

  const changes = checkThenApply(cwd)

  expect(changes).toContainEqual({
    path: `${installed}/to-edit.md`,
    action: 'change',
  })

  expect(changes.some(({ path }) => path.endsWith('/stable.md'))).toBe(false)
})

test.each(['current', 'older'] as const)(
  'an interrupted in-place update resolves to the %s locked version',
  (locked) => {
    const cwd = fixture()
    prepareSkill(cwd, true)
    editSkill(cwd)

    interrupt(
      cwd,
      'installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { afterMove: () => process.exit(75) })',
    )

    expect(readFileSync(join(cwd, installed, 'SKILL.md'), 'utf8')).toContain(
      'Version two.',
    )

    expect(existsSync(join(cwd, installed, 'zz-new.md'))).toBe(false)

    if (locked === 'current') pinUpdatedSkill(cwd)

    const changes = checkThenApply(cwd).filter(({ path }) =>
      path.startsWith(installed + '/'),
    )

    expect(changes.some(({ path }) => path.endsWith('/stable.md'))).toBe(false)

    if (locked === 'current') {
      expect(changes).toContainEqual({
        path: `${installed}/zz-new.md`,
        action: 'create',
      })

      expect(changes).toContainEqual({
        path: `${installed}/to-edit.md`,
        action: 'change',
      })
    } else {
      expect(changes).toEqual([
        { path: `${installed}/SKILL.md`, action: 'change' },
      ])

      expect(existsSync(join(cwd, installed, 'zz-new.md'))).toBe(false)
    }
  },
)

test('check lists the actual files deleted when sync finishes an interrupted removal', () => {
  const cwd = fixture()
  prepareSkill(cwd, false)
  interruptRemoval(cwd, 'afterWrite')

  const changes = checkThenApply(cwd)

  expect(
    changes.some(
      ({ path, action }) =>
        path.startsWith('.atlas/skill-removals/') && action === 'delete',
    ),
  ).toBe(true)
})

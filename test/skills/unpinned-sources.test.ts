import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  diagnosticRow,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'
import {
  unpinnedCatalog,
  sourceAdvice,
  editState,
} from '../support/unpinned-catalog.ts'

const { test } = homesSupport
const { run, instructions, expectNoOutput, success } = skillsSupport

test('doctor protects a retiring copy that may hold an unpinned skill source', () => {
  const { cwd, copy } = unpinnedCatalog()
  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)
  expect(doctor.stderr).toBe('')

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      '.agents/skills/review-check/.atlas-skill.json',
      `Skill copy "review-check" is in a folder the skill is no longer selected for. This machine's install record shows that Atlas created it. ${sourceAdvice}`,
    ),
  )

  expectNoOutput(doctor, 'To delete')
  expectNoOutput(doctor, 'Move it aside')
  expect(existsSync(join(copy, 'catalog/notes/1.0.0.json'))).toBe(true)
})

test('doctor protects a leftover copy beyond the retirement plan', () => {
  const { cwd, copy } = unpinnedCatalog()
  const selections = join(cwd, 'atlas.skills.json')
  const state = JSON.parse(readFileSync(selections, 'utf8'))
  delete state.skills['review-check']
  writeFileSync(selections, JSON.stringify(state))

  const doctor = run(cwd, 'doctor')

  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      '.agents/skills/review-check/.atlas-skill.json',
      `Skill copy "review-check" holds an Atlas ownership file, but the skill is not selected for this folder. ${sourceAdvice}`,
    ),
  )

  expectNoOutput(doctor, 'To delete')
  expectNoOutput(doctor, 'Move it aside')
  expect(existsSync(join(copy, 'catalog/notes/1.0.0.json'))).toBe(true)
})

test('doctor protects the route to an unpinned source through a replacement link', () => {
  const { cwd, copy } = unpinnedCatalog()
  const moved = join(cwd, 'moved-review-check')
  renameSync(copy, moved)
  symlinkSync(moved, copy, 'dir')

  const doctor = run(cwd, 'doctor')

  expect(doctor.code).toBe(1)
  expect(doctor.stdout).toContain(sourceAdvice)
  expectNoOutput(doctor, 'To delete')
  expectNoOutput(doctor, 'Move it aside')
  expect(existsSync(join(copy, 'catalog/notes/1.0.0.json'))).toBe(true)
})

test.each([
  ['sync', []],
  ['sync --dry-run', ['--dry-run']],
])(
  '%s protects a retiring copy that may hold an unpinned skill source',
  (_, flags: string[]) => {
    const { cwd, copy } = unpinnedCatalog()
    const result = run(cwd, 'sync', ...flags)

    expect(result.code).toBe(1)

    expect(result.stderr).toContain(
      'Missing or stale lock for skill "notes-check"',
    )

    expect(result.stderr).toContain(shownPath(copy))
    expect(result.stderr).toContain(sourceAdvice)
    expectNoOutput(result, 'To delete')
    expectNoOutput(result, 'Move it aside')
    expect(existsSync(join(copy, 'catalog/notes/1.0.0.json'))).toBe(true)
    expect(existsSync(join(cwd, '.claude/skills/review-check'))).toBe(false)
  },
)

test.each([
  ['a copy that has not moved', undefined],
  ['a staged removal', 'afterRemove'],
] as const)(
  'doctor qualifies the restore step for %s when another journal stops sync',
  (_, interruption) => {
    const { cwd, copy } = unpinnedCatalog(interruption)
    const folder = join(cwd, '.atlas/skill-transactions')
    mkdirSync(folder, { recursive: true })
    const journal = '9712a000-fbf2-4982-a009-8db8c551cb17.json'
    writeFileSync(join(folder, journal), '{}')

    const doctor = run(cwd, 'doctor')

    const stopped = `atlas sync stops at .atlas/skill-transactions/${journal} first. After you fix it, `

    // The pin line is a later stop and gives its own steps. A copy that holds
    // the source waits on the journal too.
    const expected = interruption
      ? `Move the previous folder back to "${shownPath(copy)}" and restore any missing files.`
      : sourceAdvice.replace(
          'Rerun atlas skill add',
          `${stopped}rerun atlas skill add`,
        )

    expect(doctor.code).toBe(1)
    expect(doctor.stdout).toContain(journal)
    expect(doctor.stdout).toContain(expected)

    const pinRow = doctor.stdout
      .split('\n')
      .find((line) =>
        diagnosticRow('warn', 'atlas.skills.lock.json').test(line),
      )

    expect(pinRow?.split(stopped)).toHaveLength(2)
    expect(pinRow).toContain(`${stopped}atlas sync stops here.`)
    expectNoOutput(doctor, 'To delete')
  },
)

test.each(['folder', 'link'])(
  'doctor reports the blocked target before the restore step for a retired %s',
  (kind) => {
    const { cwd, copy } = unpinnedCatalog()
    const target = join(cwd, '.claude/skills/review-check')
    mkdirSync(target, { recursive: true })
    writeFileSync(join(target, 'SKILL.md'), instructions)

    if (kind === 'link') {
      const moved = join(cwd, 'moved-review-check')
      renameSync(copy, moved)
      symlinkSync(moved, copy, 'dir')
    }

    const doctor = run(cwd, 'doctor')

    expect(doctor.code).toBe(1)

    expect(doctor.stdout).toContain(
      `An unmanaged skill exists at "${shownPath(target)}". Move it aside before installing with Atlas.`,
    )

    expect(doctor.stdout).toContain(
      `atlas sync stops at .claude/skills/review-check/SKILL.md first. After you fix it, atlas sync checks the old copy. ${sourceAdvice.replace('This folder', 'The old copy').replace('Leave it', 'Leave the old copy')}`,
    )

    expectNoOutput(doctor, 'To delete')
  },
)

test('doctor and sync name a shared catalog copy for every unpinned skill', () => {
  const { cwd, copy } = unpinnedCatalog()
  const lock = join(cwd, 'atlas.skills.lock.json')
  const withoutPins = readFileSync(lock)
  const catalog = join(copy, 'catalog')
  const extra = join(catalog, 'tasks/skills/task-check')
  mkdirSync(extra, { recursive: true })

  writeFileSync(
    join(extra, 'SKILL.md'),
    instructions.replace('review-check', 'task-check'),
  )

  writeFileSync(
    join(catalog, 'tasks/1.0.0.json'),
    '{"schema":1,"name":"tasks","version":"1.0.0","resources":[{"kind":"skill","path":"skills/task-check"}]}',
  )

  success(cwd, 'skill', 'add', 'team/tasks@1.0.0', '--host', 'codex')
  writeFileSync(lock, withoutPins)

  const doctor = run(cwd, 'doctor')
  const sync = run(cwd, 'sync', '--dry-run')
  expect(doctor.code).toBe(1)
  expect(sync.code).toBe(1)

  for (const name of ['notes-check', 'task-check']) {
    const message = `Missing or stale lock for skill "${name}". Atlas found a skill copy at "${shownPath(copy)}". ${sourceAdvice.replace('notes-check', name)}`
    expect(doctor.stdout).toContain(message)
    expect(sync.stderr).toContain(message)
  }

  const combined =
    'This folder may hold the source of the selected skills "notes-check" and "task-check". Leave it in place. For each skill, rerun atlas skill add with the same source and hosts to restore the pins, then run atlas sync.'

  expect(doctor.stdout).toContain(combined)

  const removed = run(cwd, 'skill', 'remove', 'review-check')
  expect(removed.code).toBe(0)
  expect(removed.stderr).toContain(combined)
  expectNoOutput(removed, sourceAdvice)
  expectNoOutput(doctor, 'To delete')
})

test('sync asks to configure a missing source alias without naming an arbitrary copy', () => {
  const { cwd, copy } = unpinnedCatalog()

  editState(cwd, 'atlas.json', (state) => {
    delete state.sources.team
  })

  const sync = run(cwd, 'sync', '--dry-run')
  expect(sync.code).toBe(1)

  expect(sync.stderr).toContain(
    'Check the catalog source for the selected skill "notes-check" in atlas.json and fix its configuration. Rerun atlas skill add',
  )

  expectNoOutput(sync, shownPath(copy))
})

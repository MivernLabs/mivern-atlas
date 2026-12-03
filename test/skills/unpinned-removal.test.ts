import { join } from 'node:path'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, shownPath, skillsSupport } from '../support/index.ts'
import { unpinnedCatalog, sourceAdvice } from '../support/unpinned-catalog.ts'

const { test } = homesSupport

const {
  fixture,
  localSkill,
  run,
  instructions,
  expectNoOutput,
  success,
  successWithWarnings,
} = skillsSupport

test('interrupted removal gives no delete advice for a copy that may hold an unpinned skill source', () => {
  const { cwd, copy } = unpinnedCatalog('afterWrite')
  const doctor = run(cwd, 'doctor')

  expect(doctor.code).toBe(1)
  expect(doctor.stdout).toContain(sourceAdvice)
  expectNoOutput(doctor, 'To delete')
  expectNoOutput(doctor, 'Move it aside')

  for (const flags of [['--dry-run'], []]) {
    const result = run(cwd, 'skill', 'remove', 'review-check', ...flags)

    expect(result.code).toBe(0)

    expect(result.stdout + result.stderr).toContain(
      'from an interrupted removal',
    )

    expect(result.stdout + result.stderr).toContain(sourceAdvice)
    expectNoOutput(result, 'To delete')
    expectNoOutput(result, 'Move it aside')
    expect(existsSync(join(copy, 'catalog/notes/1.0.0.json'))).toBe(true)
  }
})

// A lock restored from version control can lack the pin of a selected skill.
// Atlas then finds a local source from the selection's request.
test('skill remove keeps a copy that holds the source of a selected skill without a pin', () => {
  const cwd = fixture()
  const nested = join(localSkill(cwd), 'nested')
  mkdirSync(nested)

  writeFileSync(
    join(nested, 'SKILL.md'),
    instructions.replace('name: review-check', 'name: nested-check'),
  )

  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  const lock = join(cwd, 'atlas.skills.lock.json')
  const older = readFileSync(lock)
  const copy = join(cwd, '.agents/skills/review-check')

  success(
    cwd,
    'skill',
    'add',
    './.agents/skills/review-check/nested',
    '--host',
    'codex',
  )

  writeFileSync(lock, older)

  const result = successWithWarnings(cwd, 'skill', 'remove', 'review-check')

  expect(result.stderr).toContain(
    'This folder may hold the source of the selected skill "nested-check". Leave it in place. Rerun atlas skill add with the same source and hosts to restore its pin, then run atlas sync.',
  )

  expectNoOutput(result, 'To delete')
  expectNoOutput(result, 'Move it aside')

  expect(existsSync(join(copy, 'nested/SKILL.md'))).toBe(true)
})

// A sourced pack skill without a pin reads a catalog folder that Atlas finds
// from the manifest. A copy that holds that folder may hold the skill's
// source, so removal keeps it.
test('skill remove keeps a copy that holds the catalog of a selected pack skill without a pin', () => {
  const cwd = fixture()
  const catalog = join(localSkill(cwd), 'catalog')

  mkdirSync(join(catalog, 'notes/skills/notes-check'), { recursive: true })

  writeFileSync(
    join(catalog, 'notes/1.0.0.json'),
    '{"schema":1,"name":"notes","version":"1.0.0","resources":[{"kind":"skill","path":"skills/notes-check"}]}',
  )

  writeFileSync(
    join(catalog, 'notes/skills/notes-check/SKILL.md'),
    instructions.replace('name: review-check', 'name: notes-check'),
  )

  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  const lock = join(cwd, 'atlas.skills.lock.json')
  const older = readFileSync(lock)
  const copy = join(cwd, '.agents/skills/review-check')
  const manifest = JSON.parse(readFileSync(join(cwd, 'atlas.json'), 'utf8'))

  writeFileSync(
    join(cwd, 'atlas.json'),
    JSON.stringify({
      ...manifest,
      sources: { team: './.agents/skills/review-check/catalog' },
    }),
  )

  success(cwd, 'skill', 'add', 'team/notes@1.0.0', '--host', 'codex')
  writeFileSync(lock, older)

  const result = run(cwd, 'skill', 'remove', 'review-check')

  expect(result.code).toBe(0)

  expect(result.stderr).toContain(
    'This folder may hold the source of the selected skill "notes-check". Leave it in place. Rerun atlas skill add with the same source and hosts to restore its pin, then run atlas sync.',
  )

  expectNoOutput(result, 'To delete')
  expectNoOutput(result, 'Move it aside')
  expect(existsSync(join(copy, '.atlas-skill.json'))).toBe(false)

  expect(existsSync(join(copy, 'catalog/notes/1.0.0.json'))).toBe(true)
})

test.each(['move', 'copy'])(
  'removal recovery preserves a staged source the user restores by %s',
  (method) => {
    const { cwd, copy } = unpinnedCatalog('afterRemove')
    const skills = join(cwd, '.agents/skills')

    const staging = readdirSync(skills).find((name) =>
      name.startsWith('.atlas-staging-review-check.'),
    )!

    const previous = join(skills, staging, 'previous')

    expect(existsSync(copy)).toBe(false)
    expect(existsSync(join(previous, 'catalog/notes/1.0.0.json'))).toBe(true)

    const records = join(cwd, '.atlas/skill-removals')
    const [record] = readdirSync(records)
    const journal = join(records, record!)
    const saved = readFileSync(journal)
    const restored = `Move the previous folder back to "${shownPath(copy)}" and restore any missing files.`
    const advice = `An interrupted removal moved the source-holding folder to "${shownPath(previous)}" and may have deleted part of it. ${restored} Rerun atlas skill add with the same source and hosts to restore its pin, then run atlas sync.`

    for (const args of [
      ['skill', 'remove', 'review-check', '--dry-run'],
      ['skill', 'remove', 'review-check'],
      ['sync', '--dry-run'],
      ['sync'],
      ['doctor'],
    ]) {
      const result = run(cwd, ...args)
      expect(result.code).toBe(args[0] === 'skill' ? 0 : 1)
      const output = result.stdout + result.stderr

      expect(output).toContain(advice)
      expectNoOutput(result, 'To delete')
      expectNoOutput(result, 'Leave it in place')
      expectNoOutput(result, 'finish interrupted removal')
      expectNoOutput(result, 'removal is complete')
      expect(readFileSync(journal)).toEqual(saved)
      expect(existsSync(join(previous, 'catalog/notes/1.0.0.json'))).toBe(true)
      expect(existsSync(copy)).toBe(false)

      if (args[0] === 'doctor') {
        expect(output).toContain(
          'Follow the restore steps on the skill lock line before running atlas sync.',
        )

        expectNoOutput(result, 'Run atlas sync to recover it')
      }
    }

    const removed = 'catalog/notes/skills/notes-check/SKILL.md'
    expect(existsSync(join(previous, removed))).toBe(false)

    if (method === 'move') {
      renameSync(previous, copy)
    } else {
      cpSync(previous, copy, { recursive: true })

      const repair = `Restore any missing files at "${shownPath(copy)}". Then move the previous folder at "${shownPath(previous)}" out of the staging folder. Rerun atlas skill add with the same source and hosts to restore its pin, then run atlas sync.`

      for (const args of [
        ['skill', 'remove', 'review-check', '--dry-run'],
        ['skill', 'remove', 'review-check'],
        ['sync'],
        ['doctor'],
      ]) {
        const result = run(cwd, ...args)
        expect(result.code).toBe(args[0] === 'skill' ? 0 : 1)
        expect(result.stdout + result.stderr).toContain(repair)
        expectNoOutput(result, 'Move it aside')
        expectNoOutput(result, 'Leave it in place')
        expect(readFileSync(journal)).toEqual(saved)
        expect(existsSync(previous)).toBe(true)
      }
    }

    writeFileSync(
      join(copy, removed),
      readFileSync(join(cwd, 'review-check', removed)),
    )

    if (method === 'copy') {
      const aside = join(cwd, 'previous-aside')
      renameSync(previous, aside)
      expect(existsSync(join(aside, 'catalog/notes/1.0.0.json'))).toBe(true)
    }

    successWithWarnings(
      cwd,
      'skill',
      'add',
      'team/notes@1.0.0',
      '--host',
      'codex',
    )

    expect(run(cwd, 'sync').code).toBe(0)
    expect(run(cwd, 'doctor').code).toBe(0)
    expect(readdirSync(records)).toEqual([])
    expect(existsSync(join(copy, removed))).toBe(true)
  },
)

function restoreNotesPin(cwd: string, notesPin: unknown) {
  const lock = join(cwd, 'atlas.skills.lock.json')
  const state = JSON.parse(readFileSync(lock, 'utf8'))
  state.skills['notes-check'] = notesPin
  writeFileSync(lock, JSON.stringify(state))
}

test('sync recovery preserves a staged catalog with a matching pin', () => {
  const { cwd, copy, notesPin } = unpinnedCatalog('afterRemove')
  restoreNotesPin(cwd, notesPin)

  const skills = join(cwd, '.agents/skills')

  const staging = readdirSync(skills).find((name) =>
    name.startsWith('.atlas-staging-review-check.'),
  )!

  const previous = join(skills, staging, 'previous')
  const records = join(cwd, '.atlas/skill-removals')
  const [record] = readdirSync(records)
  const journal = join(records, record!)
  const saved = readFileSync(journal)

  for (const args of [['sync', '--dry-run'], ['sync'], ['doctor']]) {
    const result = run(cwd, ...args)
    expect(result.code).toBe(0)

    expect(result.stdout + result.stderr).toContain(
      `Move the previous folder back to "${shownPath(copy)}" and restore any missing files. Then run atlas sync.`,
    )

    expectNoOutput(result, 'Rerun atlas skill add')
    expect(readFileSync(journal)).toEqual(saved)
    expect(existsSync(join(previous, 'catalog/notes/1.0.0.json'))).toBe(true)
  }
})

test('sync puts a complete staged catalog back at its recorded destination', () => {
  const { cwd, copy, notesPin } = unpinnedCatalog('afterWrite')
  restoreNotesPin(cwd, notesPin)
  const skills = join(cwd, '.agents/skills')

  const staging = readdirSync(skills).find((name) =>
    name.startsWith('.atlas-staging-review-check.'),
  )!

  const previous = join(skills, staging, 'previous')
  const records = join(cwd, '.atlas/skill-removals')

  // Model a failure on the first deletion by doing only the recorded rename.
  renameSync(copy, previous)

  expect(
    existsSync(join(previous, 'catalog/notes/skills/notes-check/SKILL.md')),
  ).toBe(true)

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(0)
  expect(doctor.stdout).toContain('Run atlas sync to recover it.')
  expectNoOutput(doctor, 'Move the previous folder back')

  const sync = successWithWarnings(cwd, 'sync')
  expectNoOutput(sync, 'Move the previous folder back')

  expect(
    existsSync(join(copy, 'catalog/notes/skills/notes-check/SKILL.md')),
  ).toBe(true)

  expect(existsSync(previous)).toBe(false)
  expect(readdirSync(records)).toEqual([])
  expect(run(cwd, 'doctor').code).toBe(0)
})

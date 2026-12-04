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
import { selectionDigest } from '../../src/skills/state/index.ts'
import { homesSupport, shownPath, skillsSupport } from '../support/index.ts'
import {
  unpinnedCatalog,
  sourceAdvice,
  editState,
} from '../support/unpinned-catalog.ts'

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
    const advice = `An interrupted removal moved a folder that may hold the source of the selected skill "notes-check" to "${shownPath(previous)}" and may have deleted part of it. ${restored} Rerun atlas skill add with the same source and hosts to restore its pin, then run atlas sync.`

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

    for (const flags of [['--dry-run'], []]) {
      const result = run(
        cwd,
        'skill',
        'add',
        'team/notes@1.0.0',
        '--host',
        'codex',
        ...flags,
      )

      expect(result.code).toBe(1)

      expect(result.stderr).toContain(
        `The configured source folder "${shownPath(join(copy, 'catalog'))}" for "team/notes" is missing.`,
      )

      expect(result.stderr).toContain(
        `An interrupted removal moved a folder that may hold the source of the selected skill "notes-check" to "${shownPath(previous)}" and may have deleted part of it. ${restored}`,
      )

      expect(result.stderr).toContain(
        'Rerun atlas skill add with the same source and hosts to restore its pin, then run atlas sync.',
      )

      expectNoOutput(result, 'ENOENT')
      expectNoOutput(result, 'Report this error')
      expect(readFileSync(journal)).toEqual(saved)
      expect(existsSync(previous)).toBe(true)
      expect(existsSync(copy)).toBe(false)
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

    const added = successWithWarnings(
      cwd,
      'skill',
      'add',
      'team/notes@1.0.0',
      '--host',
      'codex',
    )

    expect(added.stderr).toContain(
      `Kept skill copy at ${shownPath(copy)} from an interrupted removal. Removed the .atlas-skill.json file that Atlas added to it. This folder holds the source of the selected skill "notes-check". Leave it in place.`,
    )

    expectNoOutput(added, 'To delete')
    expectNoOutput(added, 'rm -r')
    expectNoOutput(added, 'Remove-Item')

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

  expect(sync.stderr).toContain(
    `Kept skill copy at ${shownPath(copy)} from an interrupted removal. Removed the .atlas-skill.json file that Atlas added to it. This folder holds the source of the selected skill "notes-check". Leave it in place.`,
  )

  expectNoOutput(sync, 'Move the previous folder back')
  expectNoOutput(sync, 'To delete')
  expectNoOutput(sync, 'rm -r')
  expectNoOutput(sync, 'Remove-Item')

  expect(
    existsSync(join(copy, 'catalog/notes/skills/notes-check/SKILL.md')),
  ).toBe(true)

  expect(existsSync(previous)).toBe(false)
  expect(readdirSync(records)).toEqual([])
  expect(run(cwd, 'doctor').code).toBe(0)
})

function stagedPrevious(cwd: string) {
  const skills = join(cwd, '.agents/skills')

  const staging = readdirSync(skills).find((name) =>
    name.startsWith('.atlas-staging-review-check.'),
  )!

  return join(skills, staging, 'previous')
}

test.each([
  ['sync', []],
  ['sync --dry-run', ['--dry-run']],
] as const)(
  '%s with a matching pin and no cache prints the staged source restore step',
  (_, flags) => {
    const { cwd, copy, notesPin } = unpinnedCatalog('afterRemove')
    restoreNotesPin(cwd, notesPin)
    renameSync(join(cwd, '.atlas/skill-cache'), join(cwd, 'cache-aside'))
    const result = run(cwd, 'sync', ...flags)

    expect(result.code).toBe(1)

    expect(result.stderr).toContain(
      `Move the previous folder back to "${shownPath(copy)}" and restore any missing files. Then run atlas sync.`,
    )

    expectNoOutput(result, 'Check sources.team')
    expectNoOutput(result, 'Rerun atlas skill add')
  },
)

test('skill add and doctor put the restore step after a journal that stops sync', () => {
  const { cwd, copy } = unpinnedCatalog('afterRemove')
  const folder = join(cwd, '.atlas/skill-transactions')
  const record = '9712a000-fbf2-4982-a009-8db8c551cb17.json'
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, record), '{}')

  const step = `ove the previous folder back to "${shownPath(copy)}" and restore any missing files.`

  // Doctor names the journal before the pin line, which gives the step.
  const doctor = run(cwd, 'doctor').stdout
  expect(doctor).toContain(`M${step}`)

  expect(doctor).toContain(
    `atlas sync stops at .atlas/skill-transactions/${record} first. After you fix it, atlas sync stops here.`,
  )

  expect(
    run(cwd, 'skill', 'add', 'team/notes@1.0.0', '--host', 'codex').stderr,
  ).toContain(
    `atlas sync stops on another record. After you fix that record, m${step}`,
  )
})

test.each(['clear', 'occupied'])(
  'skill add reports recovery of a complete staged catalog when the destination is %s',
  (destination) => {
    const { cwd, copy } = unpinnedCatalog('afterWrite')
    const previous = stagedPrevious(cwd)

    renameSync(copy, previous)

    if (destination === 'occupied') mkdirSync(copy)

    const advice =
      destination === 'clear'
        ? `An interrupted removal moved a folder that may hold the source of the selected skill "notes-check" to "${shownPath(previous)}". Move the previous folder back to "${shownPath(copy)}".`
        : `Skill destination "${shownPath(copy)}" of an interrupted removal already exists. Move it aside. Then run atlas sync for the source restore steps.`

    for (const args of [
      ['doctor'],
      ['sync'],
      ['skill', 'add', 'team/notes@1.0.0', '--host', 'codex'],
    ]) {
      const result = run(cwd, ...args)

      expect(result.code).toBe(1)
      expect(result.stdout + result.stderr).toContain(advice)
    }
  },
)

test.each(['folder', 'file', 'file with a partial backup'])(
  'doctor and sync give matching staged-source recovery steps for an occupied %s',
  (obstruction) => {
    const partial = obstruction === 'file with a partial backup'

    const { cwd, copy } = unpinnedCatalog(
      partial ? 'afterRemove' : 'afterWrite',
    )

    const previous = stagedPrevious(cwd)

    if (!partial) renameSync(copy, previous)
    if (obstruction === 'folder') cpSync(previous, copy, { recursive: true })
    else writeFileSync(copy, 'An entry the user put here.')

    const sourceFile = join(previous, 'catalog', 'notes', '1.0.0.json')
    const staged = readFileSync(sourceFile)

    const stop = `Skill destination "${shownPath(copy)}" of an interrupted removal already exists. Move it aside. Then run atlas sync for the source restore steps.`
    const sync = run(cwd, 'sync')
    expect(sync.code).toBe(1)
    expect(sync.stderr).toContain(stop)

    const doctor = run(cwd, 'doctor', '--json')
    expect(doctor.code).toBe(1)
    const rows = JSON.parse(doctor.stdout)

    expect(rows).toContainEqual(
      expect.objectContaining({
        level: 'fail',
        message: expect.stringContaining(stop),
      }),
    )

    const lock = rows.find(
      (row: { file: string }) => row.file === 'atlas.skills.lock.json',
    )

    expect(lock.level).toBe('warn')

    const advice = `An interrupted removal moved a folder that may hold the source of the selected skill "notes-check" to "${shownPath(previous)}"${partial ? ' and may have deleted part of it' : ''}. Move the previous folder back to "${shownPath(copy)}"${partial ? ' and restore any missing files' : ''}. Rerun atlas skill add with the same source and hosts to restore its pin, then run atlas sync.`
    expect(lock.message).toContain(advice)

    expectNoOutput(doctor, 'with its pinned source')
    expectNoOutput(doctor, 'To delete')
    expectNoOutput(doctor, 'rm -r')
    expectNoOutput(doctor, 'Remove-Item')
    expect(readFileSync(sourceFile)).toEqual(staged)
    expect(existsSync(copy)).toBe(true)

    renameSync(copy, join(cwd, 'obstruction-aside'))
    const retry = run(cwd, 'sync')

    expect(retry.code).toBe(1)
    expect(retry.stderr).toContain(advice)
    expect(readFileSync(sourceFile)).toEqual(staged)
    expect(existsSync(copy)).toBe(false)

    renameSync(previous, copy)

    if (partial) {
      const skill = join(
        'catalog',
        'notes',
        'skills',
        'notes-check',
        'SKILL.md',
      )

      cpSync(join(cwd, 'review-check', skill), join(copy, skill))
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
  },
)

test('sync keeps the staged source behind a file when it can load the pinned skill', () => {
  const { cwd, copy, notesPin } = unpinnedCatalog('afterWrite')
  const previous = stagedPrevious(cwd)
  renameSync(copy, previous)
  writeFileSync(copy, 'An entry the user put here.')
  restoreNotesPin(cwd, notesPin)

  const sourceFile = join(
    previous,
    'catalog',
    'notes',
    'skills',
    'notes-check',
    'SKILL.md',
  )

  const staged = readFileSync(sourceFile)
  const result = run(cwd, 'sync')

  expect(existsSync(sourceFile)).toBe(true)
  expect(readFileSync(sourceFile)).toEqual(staged)
  expect(result.code).toBe(1)

  expect(result.stderr).toContain(
    `Skill destination "${shownPath(copy)}" of an interrupted removal already exists. Move it aside so recovery can put the staged copy back.`,
  )

  expect(readFileSync(copy, 'utf8')).toBe('An entry the user put here.')
})

test.each(['afterWrite', 'afterRemove'] as const)(
  'doctor prefers the staged copy of an older source after an interruption at %s',
  (hook) => {
    const { cwd, copy, notesPin } = unpinnedCatalog(hook)
    const previous = stagedPrevious(cwd)

    if (hook === 'afterWrite') renameSync(copy, previous)

    cpSync(previous, copy, { recursive: true })
    restoreNotesPin(cwd, notesPin)

    editState(cwd, 'atlas.json', ({ sources }) => {
      sources.other = './other-catalog'
    })

    editState(cwd, 'atlas.skills.json', ({ skills }) => {
      skills['notes-check']!.request = 'other/notes@1.0.0'
    })

    const doctor = run(cwd, 'doctor', '--json')

    const lock = JSON.parse(doctor.stdout).find(
      (row: { file: string }) => row.file === 'atlas.skills.lock.json',
    )

    expect(doctor.code).toBe(1)
    expect(lock.message).toContain(`"${shownPath(previous)}"`)

    expect(lock.message).toContain(
      hook === 'afterWrite'
        ? `Move the previous folder back to "${shownPath(copy)}".`
        : `Restore any missing files at "${shownPath(copy)}".`,
    )

    expect(lock.message).not.toContain('Leave it in place')
  },
)

test.each(['selected', 'pinned'])(
  'skill add shares the stale pin recovery steps when the %s catalog is staged',
  (staged) => {
    const { cwd, copy, notesPin } = unpinnedCatalog('afterRemove')
    const previous = stagedPrevious(cwd)
    const other = join(cwd, 'other-catalog')

    cpSync(join(previous, 'catalog'), other, { recursive: true })

    writeFileSync(
      join(other, 'notes/skills/notes-check/SKILL.md'),
      instructions.replace('review-check', 'notes-check'),
    )

    editState(cwd, 'atlas.json', ({ sources }) => {
      sources.other = './other-catalog'
    })

    const stagedRequest = 'team/notes@1.0.0'
    const otherRequest = 'other/notes@1.0.0'

    if (staged === 'selected') {
      restoreNotesPin(cwd, {
        ...notesPin,
        source: 'catalog:./other-catalog:notes/skills/notes-check',
        selection: selectionDigest({ request: otherRequest, hosts: ['codex'] }),
      })
    } else {
      restoreNotesPin(cwd, notesPin)

      editState(cwd, 'atlas.skills.json', ({ skills }) => {
        skills['notes-check']!.request = otherRequest
      })
    }

    const advice = `Move the previous folder back to "${shownPath(copy)}" and restore any missing files. Rerun atlas skill add with its pinned source and hosts. Then run atlas skill remove notes-check and atlas skill add with the selected source and hosts, then run atlas sync. Run sync only after the final add.`

    for (const args of [
      ['doctor'],
      ['sync'],
      ['skill', 'add', stagedRequest, '--host', 'codex'],
    ]) {
      const result = run(cwd, ...args)

      expect(result.code).toBe(1)
      expect(result.stdout + result.stderr).toContain(advice)
    }
  },
)

test('skill add prints no delete command for an unmoved copy holding a local catalog source', () => {
  const { cwd, copy } = unpinnedCatalog('afterWrite')

  const preview = successWithWarnings(
    cwd,
    'skill',
    'add',
    'team/notes@1.0.0',
    '--host',
    'codex',
    '--dry-run',
  )

  expect(preview.stderr).toContain(
    `Would keep skill copy at ${shownPath(copy)} from an interrupted removal. Would remove the .atlas-skill.json file that Atlas added to it. This folder holds the source of the selected skill "notes-check". Leave it in place.`,
  )

  expectNoOutput(preview, 'To delete')
  expectNoOutput(preview, 'rm -r')
  expectNoOutput(preview, 'Remove-Item')

  const added = successWithWarnings(
    cwd,
    'skill',
    'add',
    'team/notes@1.0.0',
    '--host',
    'codex',
  )

  expect(added.stderr).toContain(
    `Kept skill copy at ${shownPath(copy)} from an interrupted removal. Removed the .atlas-skill.json file that Atlas added to it. This folder holds the source of the selected skill "notes-check". Leave it in place.`,
  )

  expectNoOutput(added, 'To delete')
  expectNoOutput(added, 'rm -r')
  expectNoOutput(added, 'Remove-Item')
  expect(existsSync(join(copy, 'catalog/notes/1.0.0.json'))).toBe(true)
  expect(run(cwd, 'sync').code).toBe(0)
  expect(run(cwd, 'doctor').code).toBe(0)
})

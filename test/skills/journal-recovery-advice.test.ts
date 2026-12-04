import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { expect } from 'bun:test'
import { fileIdentity, pathValue } from '../../src/files/index.ts'
import { openJournal } from '../../src/skills/recovery/index.ts'
import { applyRemoval } from '../../src/skills/removal/index.ts'
import { SourceFolders } from '../../src/skills/source-holders.ts'
import { sourceRemovalCopies } from '../../src/skills/source-removals.ts'
import { SkillState } from '../../src/skills/state/index.ts'
import {
  folderDeleteCommand,
  homesSupport,
  shellArgument,
  shownPath,
  skillsSupport,
} from '../support/index.ts'
import { interruptedRecovery } from '../support/staging-recovery.ts'

const { test } = homesSupport

const { fixture, instructions, interrupt, localSkill, run, success } =
  skillsSupport

test('doctor gives the removal preview advice for a copied replacement', () => {
  const { cwd } = interruptedRecovery({
    kind: 'removal',
    layout: 'project',
    phase: 'afterWrite',
  })

  const copy = join(cwd, '.agents', 'skills', 'review-check')
  const saved = join(cwd, 'original-copy')
  const marker = join(copy, '.atlas-skill.json')
  const originalMarker = readFileSync(marker, 'utf8')
  renameSync(copy, saved)
  cpSync(saved, copy, { recursive: true })

  const doctor = run(cwd, 'doctor')
  const preview = run(cwd, 'sync', '--dry-run')
  const sync = run(cwd, 'sync')
  const reason = 'because it changed after the removal was interrupted.'
  const keep = `Would keep skill copy at ${shownPath(copy)} from an interrupted removal ${reason}`
  const command = folderDeleteCommand(copy)

  expect(preview.code).toBe(0)
  expect(preview.stderr).toContain(keep)
  expect(preview.stderr).toContain(command)
  expect(sync.code).toBe(0)
  expect(sync.stderr).toContain(keep.replace('Would keep', 'Kept'))
  expect(sync.stderr).toContain(command)
  expect(readFileSync(marker, 'utf8')).toBe(originalMarker)
  expect(doctor.code).toBe(0)
  expect(doctor.stdout).toContain(keep)
  expect(doctor.stdout).toContain(command)
  expect(doctor.stdout).not.toContain('to finish its recorded removal')
})

test('doctor gives the install recovery preview before cleanup starts', () => {
  const { cwd, stage, scope, before } = interruptedRecovery({
    layout: 'project',
  })

  expect(JSON.parse(before).cleaning).toBeUndefined()

  const preview = run(cwd, 'sync', '--dry-run', ...scope)
  const doctor = run(cwd, 'doctor', ...scope)
  const clean = `Would clean recorded skill staging at ${shownPath(stage)}.`

  expect(preview.code).toBe(0)
  expect(preview.stdout).toContain(clean)
  expect(doctor.stdout).toContain(clean)
  expect(doctor.code).toBe(0)
  expect(doctor.stdout).toContain(`${clean} atlas sync changes no skill while`)
})

test.each(['install', 'removal'] as const)(
  '%s recovery names unexpected or modified staging entries and repeats the scope',
  (kind) => {
    const recovery = interruptedRecovery({
      kind,
      nested: true,
      phase: kind === 'removal' ? 'cleanup' : 'default',
    })

    const { cwd, scope, host, base, stage, journal, before } = recovery
    const folder = join(stage, kind === 'install' ? 'staged' : 'previous')
    const unexpected = join(folder, '.DS_Store')
    writeFileSync(unexpected, 'Keep me.\n')

    const second =
      kind === 'removal' ? join(folder, 'SKILL.md') : join(folder, 'extra.txt')

    writeFileSync(second, 'Keep me too.\n')
    const outer = join(stage, 'outer.txt')
    writeFileSync(outer, 'Keep this as well.\n')

    const omitted = join(folder, 'z-last.txt')
    writeFileSync(omitted, 'Keep this too.\n')

    for (const args of [
      ['sync'],
      ['sync', '--dry-run'],
      ['doctor'],
      ['skill', 'add', './review-check', '--host', host],
      ['skill', 'remove', 'review-check'],
    ]) {
      const result = run(cwd, ...args, ...scope)
      const output = args[0] === 'doctor' ? result.stdout : result.stderr

      expect(result.code).toBe(1)

      expect(output).toContain(
        'Unexpected or modified content in skill transaction',
      )

      expect(output).toContain(shownPath(unexpected))
      expect(output).toContain(shownPath(second))
      expect(output).toContain(shownPath(outer))
      expect(output).toContain(' and 1 more. Atlas keeps the journal.')
      expect(output).not.toContain(shownPath(omitted))

      expect(output).toContain(
        `Then run atlas sync --scope user --home ${shellArgument(base)}.`,
      )

      expect(readFileSync(journal, 'utf8')).toBe(before)
    }
  },
)

test('removal cleanup names the staging path when its plan no longer applies', () => {
  const { cwd, stage, journal, destination } = interruptedRecovery({
    kind: 'removal',
    layout: 'project',
    phase: 'afterWrite',
  })

  const root = pathValue(cwd)

  const entry = openJournal(root, 'project', {
    record: journal,
    kind: 'removal',
  })!

  expect(() =>
    applyRemoval(root, { scope: 'project', flags: '' }, entry, {
      planned: { action: 'finish' },
      readers: () => {
        renameSync(stage, join(cwd, 'stage-aside'))

        return new Set()
      },
    }),
  ).toThrow(
    `Check these entries: ${shownPath(stage)} (missing), ${shownPath(destination)}.`,
  )

  expect(existsSync(journal)).toBe(true)
  expect(existsSync(destination)).toBe(true)
})

test('removal cleanup marks both paths when staging and the copy are missing', () => {
  const { cwd, stage, journal, destination } = interruptedRecovery({
    kind: 'removal',
    layout: 'project',
    phase: 'afterWrite',
  })

  const root = pathValue(cwd)

  const entry = openJournal(root, 'project', {
    record: journal,
    kind: 'removal',
  })!

  expect(() =>
    applyRemoval(root, { scope: 'project', flags: '' }, entry, {
      planned: { action: 'drop' },
      readers: () => {
        renameSync(stage, join(cwd, 'stage-aside'))
        renameSync(destination, join(cwd, 'copy-aside'))

        return new Set()
      },
    }),
  ).toThrow(
    `Check these entries: ${shownPath(stage)} (missing), ${shownPath(destination)} (missing).`,
  )

  expect(existsSync(journal)).toBe(true)
})

test('recovery names a missing live folder once', () => {
  const { cwd, scope, destination } = interruptedRecovery({
    phase: 'cleanup',
    nested: true,
  })

  const folder = join(destination, 'sub')
  renameSync(folder, join(cwd, 'sub-aside'))

  const preview = run(cwd, 'sync', '--dry-run', ...scope)
  expect(preview.code).toBe(1)

  expect(preview.stderr).toContain(
    `Check this entry: ${shownPath(folder)} (missing). Atlas keeps the journal.`,
  )
})

test('a new folder counts as one unexpected staging entry', () => {
  const { cwd, stage, scope } = interruptedRecovery({
    kind: 'removal',
    phase: 'cleanup',
  })

  const folder = join(stage, 'previous', 'notes')
  mkdirSync(folder)

  for (let index = 0; index < 20; index++) {
    writeFileSync(join(folder, `n${index}.md`), 'Notes.\n')
  }

  const preview = run(cwd, 'sync', '--dry-run', ...scope)
  expect(preview.code).toBe(1)

  expect(preview.stderr).toContain(
    `Check this entry: ${shownPath(folder)}. Atlas keeps the journal.`,
  )
})

test('removal recovery lists top-level extras in name order', () => {
  const { cwd, stage, scope } = interruptedRecovery({ kind: 'removal' })
  const names = ['z.txt', 'c.txt', 'b.txt', 'a.txt']

  for (const name of names) writeFileSync(join(stage, name), 'Keep me.\n')

  const first = ['a.txt', 'b.txt', 'c.txt'].map((name) =>
    shownPath(join(stage, name)),
  )

  const preview = run(cwd, 'sync', '--dry-run', ...scope)
  expect(preview.code).toBe(1)

  expect(preview.stderr).toContain(
    `Check these entries: ${first.join(', ')} and 1 more.`,
  )

  expect(preview.stderr).not.toContain(shownPath(join(stage, 'z.txt')))
})

function publicationInterrupted(
  when: 'before-publish' | 'before-move' | 'published',
) {
  const cwd = fixture()
  const source = localSkill(cwd)
  success(cwd, 'init')

  if (when === 'before-move') {
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    writeFileSync(join(source, 'SKILL.md'), instructions + '\nChanged.\n')
  }

  const before = when === 'published' ? 'undefined' : '() => process.exit(75)'

  interrupt(
    cwd,
    `installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, ${before}, {
      rename(from, to) {
        require("node:fs").renameSync(from, to);
        process.exit(75);
      },
    })`,
  )

  const copy = join(cwd, '.agents', 'skills', 'review-check')

  return { cwd, copy }
}

test.each(['before-move', 'published'] as const)(
  'recovery names an extra file in the live copy when interrupted %s',
  (when) => {
    const { cwd, copy } = publicationInterrupted(when)
    const extra = join(copy, '.DS_Store')
    writeFileSync(extra, 'Keep me.\n')

    const preview = run(cwd, 'sync', '--dry-run')
    const doctor = run(cwd, 'doctor')
    expect(preview.code).toBe(1)
    expect(doctor.code).toBe(1)
    expect(preview.stderr).toContain(`Check this entry: ${shownPath(extra)}.`)
    expect(doctor.stdout).toContain(`Check this entry: ${shownPath(extra)}.`)
  },
)

test.each(['file', 'folder'])(
  'install recovery marks a missing staged %s',
  (kind) => {
    const { cwd, copy } = publicationInterrupted('before-publish')

    const stage = readdirSync(dirname(copy)).find((name) =>
      name.startsWith('.atlas-staging-'),
    )!

    const staged = join(dirname(copy), stage, 'staged')
    const missing = kind === 'file' ? join(staged, 'SKILL.md') : staged
    renameSync(missing, join(cwd, 'entry-aside'))

    const preview = run(cwd, 'sync', '--dry-run')
    expect(preview.code).toBe(1)

    expect(preview.stderr).toContain(
      `Check this entry: ${shownPath(missing)} (missing).`,
    )
  },
)

test.each(['drop', 'finish'] as const)(
  'doctor reports the journal alone when %s leaves an unselected copy',
  (action) => {
    const { cwd, stage, destination } = interruptedRecovery({
      kind: 'removal',
      layout: 'project',
      phase: action === 'drop' ? 'afterWrite' : 'cleanup',
    })

    if (action === 'drop') renameSync(stage, join(cwd, 'stage-aside'))
    else {
      const source = join(cwd, 'review-check')
      cpSync(source, destination, { recursive: true })

      writeFileSync(
        join(destination, '.atlas-skill.json'),
        readFileSync(join(stage, 'previous', '.atlas-skill.json')),
      )
    }

    const doctor = run(cwd, 'doctor')
    expect(doctor.code).toBe(0)

    expect(doctor.stdout).toContain(
      action === 'drop'
        ? 'Would leave the folder at that path as it is.'
        : 'Would leave what now sits at that path as it is.',
    )

    expect(doctor.stdout).not.toContain('holds an Atlas ownership file')
    expect(doctor.stdout).not.toContain('to finish its recorded removal')
    expect(doctor.stdout).not.toContain('To delete')
  },
)

const caseProbe = fixture()
writeFileSync(join(caseProbe, 'probe'), '')
const ignoresCase = existsSync(join(caseProbe, 'PROBE'))

test.skipIf(!ignoresCase)(
  'doctor skips a journaled replacement with a different case',
  () => {
    const { cwd, stage, journal, destination } = interruptedRecovery({
      kind: 'removal',
      layout: 'project',
      phase: 'cleanup',
    })

    const replacement = join(dirname(destination), 'Review-Check')
    cpSync(join(cwd, 'review-check'), replacement, { recursive: true })

    writeFileSync(
      join(replacement, '.atlas-skill.json'),
      readFileSync(join(stage, 'previous', '.atlas-skill.json')),
    )

    const doctor = run(cwd, 'doctor')
    expect(doctor.code).toBe(0)

    expect(doctor.stdout).toContain(
      'Would leave what now sits at that path as it is.',
    )

    expect(doctor.stdout).not.toContain('to finish its recorded removal')
    expect(doctor.stdout).not.toContain('To delete')
    expect(doctor.stdout).not.toContain(folderDeleteCommand(replacement))
    expect(doctor.stdout).not.toContain('holds an Atlas ownership file')

    const root = pathValue(cwd)
    const command = { scope: 'project', flags: '' } as const

    const entry = openJournal(root, 'project', {
      record: journal,
      kind: 'removal',
    })!

    const reported = sourceRemovalCopies({
      root,
      command,
      state: new SkillState(root, command.scope).read(),
      sources: new SourceFolders(),
      recoveries: [{ ...entry, removal: { action: 'finish', leaves: true } }],
      blockedRestores: new Map(),
      stoppedCopies: new Set(),
    })

    expect(reported.reportedCopyIdentities).toEqual(
      new Set([fileIdentity(replacement)!]),
    )
  },
)

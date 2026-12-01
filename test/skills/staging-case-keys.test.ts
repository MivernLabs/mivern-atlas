import { join } from 'node:path'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { diskCase, pathValue } from '../../src/files/index.ts'
import {
  hostFolders,
  leftoverStaging,
} from '../../src/skills/retirement/index.ts'
import { type JournalStaging } from '../../src/skills/journal-diagnostics.ts'
import { type Diagnostic } from '../../src/project/index.ts'
import { homesSupport } from '../support/index.ts'

const { test, directory } = homesSupport

const id = '0a1b2c3d-0000-4000-8000-000000000001'
const stage = `.atlas-staging-review-check.${id}`

// A diagnostic message as the text that doctor prints.
function messageText(message: Diagnostic['message']): string {
  return [message]
    .flat()
    .map((part) =>
      typeof part === 'string' ? part : 'text' in part ? part.text : '',
    )
    .join('')
}

// A project whose .agents/skills holds a staging folder, and a journal that
// spells that folder's path with .Agents/Skills, as Windows NTFS keeps the
// spelling it was given. pathCase stands for the disk's case rule.
function doctorLines(pathCase: 'sensitive' | 'kept') {
  const root = pathValue(directory('atlas-staging-keys-'))
  mkdirSync(join(root.resolved, '.agents/skills', stage), { recursive: true })
  const recorded = join(root.resolved, '.Agents/Skills', stage)

  const journal: JournalStaging = {
    record: join(root.resolved, '.atlas/skill-transactions', `${id}.json`),
    kind: 'install',
    action: 'recover',
    destination: join(root.resolved, '.Agents/Skills/review-check'),
    transaction: {
      name: 'review-check',
      route: {
        requested: '.agents/skills/review-check',
        destination: '.Agents/Skills/review-check',
      },
      staging: `.Agents/Skills/${stage}`,
      backup: `.Agents/Skills/${stage}/previous`,
      identity: 'recorded',
    },
  }

  return leftoverStaging({
    root,
    scope: 'project',
    bases: [join(root.written, '.agents/skills')],
    folders: hostFolders(root, 'project'),
    journals: new Map([[recorded, journal]]),
    unreadable: new Map(),
    label: (file) => file,
    syncStops: false,
    pathCase: () => pathCase,
  }).map(({ message }) => messageText(message))
}

test('doctor matches a journal staging path that differs from the scanned folder only in case', () => {
  const lines = doctorLines('kept')

  expect(lines).toHaveLength(1)

  expect(lines[0]).toContain(
    'Skill staging directory belongs to a recorded transaction.',
  )
})

// Whether resolving a path on this disk gives the disk's spelling, as on
// macOS. Doctor then finds the scanned folder from the journal's path
// whatever the case rule says.
function resolvesCase() {
  const folder = directory('atlas-staging-keys-')
  writeFileSync(join(folder, 'probe'), '')

  return diskCase(folder) === 'resolved'
}

// With the rule of a disk that reads case, the two spellings name
// different folders.
test.skipIf(resolvesCase())(
  'doctor compares staging paths exactly on a disk that reads case',
  () => {
    const lines = doctorLines('sensitive')

    expect(lines.join('\n')).toContain('left from an interrupted run')
  },
)

// Two journals name one staging folder in two spellings. Sync stops on the
// first and would drop the second, so the stop decides the advice and
// doctor prints no command that deletes the folder.
test('doctor keeps the stopping journal of two that spell one staging folder in two cases', () => {
  const root = pathValue(directory('atlas-staging-keys-'))
  const folder = join(root.resolved, '.agents/skills', stage)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'notes.md'), 'Notes.\n')

  const journal = (spelling: string) => ({
    record: join(root.resolved, '.atlas/skill-transactions', `${id}.json`),
    kind: 'install' as const,
    destination: join(root.resolved, spelling, 'review-check'),
    transaction: {
      name: 'review-check',
      route: {
        requested: '.agents/skills/review-check',
        destination: `${spelling}/review-check`,
      },
      staging: `${spelling}/${stage}`,
      backup: `${spelling}/${stage}/previous`,
    },
  })

  const stopping: JournalStaging = {
    ...journal('.Agents/Skills'),
    action: 'recover',
    stopped: { message: 'Stopped here.' },
  }

  const dropped: JournalStaging = {
    ...journal('.agents/skills'),
    action: 'unstarted',
  }

  const lines = leftoverStaging({
    root,
    scope: 'project',
    bases: [join(root.written, '.agents/skills')],
    folders: hostFolders(root, 'project'),
    journals: new Map<string, JournalStaging>([
      [join(root.resolved, '.Agents/Skills', stage), stopping],
      [folder, dropped],
    ]),
    unreadable: new Map(),
    label: (file) => file,
    syncStops: false,
    pathCase: () => 'kept',
  }).map(({ message }) => messageText(message))

  expect(lines).toHaveLength(1)
  expect(lines[0]).toContain('cannot recover yet. Stopped here.')
  expect(lines[0]).not.toContain('rm -r')
  expect(lines[0]).not.toContain('Remove-Item')
})

// Whether the disk that holds the test folders ignores letter case.
function ignoresCase() {
  const folder = directory('atlas-staging-keys-')
  writeFileSync(join(folder, 'probe'), '')

  return existsSync(join(folder, 'PROBE'))
}

// The scope folder ignores case, and a case-sensitive volume is mounted at
// .agents/skills. The user renamed a recorded staging folder there in
// another case. Sync finds no folder at the recorded path, so doctor must
// not match the renamed folder to the journal. The test needs a disk that
// reads case, because a disk that ignores case finds the folder under the
// recorded spelling.
test.skipIf(ignoresCase())(
  'doctor compares staging paths by the case rule of the host folder',
  () => {
    const root = pathValue(directory('atlas-staging-keys-'))
    const base = join(root.resolved, '.agents/skills')
    const renamed = `.atlas-staging-Review-Check.${id}`
    mkdirSync(join(base, renamed), { recursive: true })

    const journal: JournalStaging = {
      record: join(root.resolved, '.atlas/skill-transactions', `${id}.json`),
      kind: 'install',
      action: 'recover',
      destination: join(base, 'review-check'),
      transaction: {
        name: 'review-check',
        route: {
          requested: '.agents/skills/review-check',
          destination: '.agents/skills/review-check',
        },
        staging: `.agents/skills/${stage}`,
        backup: `.agents/skills/${stage}/previous`,
        identity: 'recorded',
      },
    }

    const lines = leftoverStaging({
      root,
      scope: 'project',
      bases: [join(root.written, '.agents/skills')],
      folders: hostFolders(root, 'project'),
      journals: new Map([[join(base, stage), journal]]),
      unreadable: new Map(),
      syncStops: false,
      label: (file) => file,
      pathCase: (folder) => (folder === base ? 'sensitive' : 'resolved'),
    }).map(({ message }) => messageText(message))

    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('left from an interrupted run')

    expect(lines[0]).toContain(
      "This folder's name ends in the id of skill install record",
    )

    expect(lines[0]).not.toContain('to recover it.')
    expect(lines[0]).not.toContain('rm -r')
    expect(lines[0]).not.toContain('Remove-Item')
  },
)

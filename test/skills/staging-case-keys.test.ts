import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { diskCase, pathValue } from '../../src/files/index.ts'
import {
  hostFolders,
  leftoverStaging,
} from '../../src/skills/retirement/index.ts'
import { type JournalStaging } from '../../src/skills/journal-diagnostics.ts'
import { homesSupport } from '../support/index.ts'

const { test, directory } = homesSupport

const id = '0a1b2c3d-0000-4000-8000-000000000001'
const stage = `.atlas-staging-review-check.${id}`

// A project whose .agents/skills holds a staging folder, and a journal that
// spells that folder's path with .Agents/Skills, as Windows NTFS keeps the
// spelling it was given. pathCase stands for the disk's case rule.
function doctorLines(pathCase: 'sensitive' | 'kept') {
  const root = pathValue(directory('atlas-staging-keys-'))
  mkdirSync(join(root.resolved, '.agents/skills', stage), { recursive: true })
  const recorded = join(root.resolved, '.Agents/Skills', stage)

  const journal: JournalStaging = {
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
    label: (file) => file,
    pathCase,
  }).map(({ message }) => [message].flat().join(''))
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

import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import {
  type SkillTransaction,
  readTransaction,
} from '../../src/skills/transactions.ts'
import { homesSupport, skillsSupport } from '../support/index.ts'

const { test } = homesSupport
const { fixture } = skillsSupport

const base = {
  name: 'review-check',
  route: {
    requested: '.claude/skills/review-check',
    destination: '.claude/skills/review-check',
  },
  staging: '.claude/skills/.atlas-staging-review-check',
  backup: '.claude/skills/.atlas-staging-review-check/previous',
}

const pin = { source: './review-check', sha256: 'a'.repeat(64) }

const copyTree = [
  { path: '', identity: 'copy', mode: 0o40755 },
  {
    path: 'SKILL.md',
    identity: 'copy-instructions',
    mode: 0o100644,
    digest: pin.sha256,
  },
]

const previous = [
  ...copyTree,
  {
    path: '.atlas-skill.json',
    identity: 'old-marker',
    mode: 0o100644,
    digest: pin.sha256,
  },
  {
    path: 'old.md',
    identity: 'old-resource',
    mode: 0o100644,
    digest: pin.sha256,
  },
]

const identity = 'staging-folder'
const staged = { identity, files: ['SKILL.md', '.atlas-skill.json'] }

const publication = {
  ...pin,
  adopted: false,
  tree: [
    { path: '', identity: 'staged-copy', mode: 0o40755 },
    ...staged.files.map((path) => ({
      path,
      identity: `staged-${path}`,
      mode: 0o100644,
      digest: pin.sha256,
    })),
  ],
}

const adoption = { ...pin, tree: copyTree }

const removal = { removal: true, previous, ownership: pin } as const

const inPlaceUpdate = {
  ...staged,
  updating: true,
  publication: { ...publication, adopted: true },
  previous,
  inPlace: true,
} as const

const stagedJournals: [string, Partial<SkillTransaction>][] = [
  ['fresh install, staging', { ...staged, updating: false }],
  ['update, staging', { ...staged, updating: true }],
  [
    'fresh install, publication recorded',
    { ...staged, updating: false, publication },
  ],
  [
    'replacement update, publication recorded',
    { ...staged, updating: true, publication, previous },
  ],
  ['in-place update, publication recorded', inPlaceUpdate],
  [
    'in-place update, deletion index recorded',
    { ...inPlaceUpdate, deleting: 0 },
  ],
]

test.each<[string, Partial<SkillTransaction>]>([
  ['fresh install or adoption, journal created', { updating: false }],
  ['update, journal created', { updating: true }],
  ['adoption recorded', { updating: false, adoption }],
  ...stagedJournals,
  ...stagedJournals.map(
    ([name, fields]): [string, Partial<SkillTransaction>] => [
      `${name}, cleaning`,
      { ...fields, cleaning: true },
    ],
  ),
  ['removal, journal created', removal],
  ['removal, staging identity recorded', { ...removal, identity }],
  [
    'removal, previous tree refreshed before move',
    {
      ...removal,
      identity,
      previous: previous.map((entry) => ({
        ...entry,
        identity: `refreshed-${entry.identity}`,
      })),
    },
  ],
])('reads the journal for %s', (_name, fields) => {
  const file = join(fixture(), 'record.json')
  const transaction = { ...base, ...fields }

  writeFileSync(file, JSON.stringify(transaction))
  expect(readTransaction(file)).toEqual(transaction)

  delete transaction.updating
  writeFileSync(file, JSON.stringify(transaction))
  expect(readTransaction(file)).toEqual(transaction)
})

test.each<[string, Record<string, unknown>]>([
  ['a string update flag', { ...staged, updating: 'true' }],
  ['a null update flag', { ...staged, updating: null }],
  ['an update flag on a removal', { ...removal, updating: false }],
  ['an update with an adoption', { updating: true, adoption }],
  [
    'an update publication without a previous tree',
    { ...staged, updating: true, publication },
  ],
  [
    'a fresh publication with a previous tree',
    { ...staged, updating: false, publication, previous },
  ],
  [
    'a fresh publication with an in-place update',
    { ...inPlaceUpdate, updating: false },
  ],
])('rejects %s', (_name, fields) => {
  const file = join(fixture(), 'record.json')

  writeFileSync(file, JSON.stringify({ ...base, ...fields }))

  expect(() => readTransaction(file)).toThrow(
    'Cannot verify skill transaction record',
  )
})

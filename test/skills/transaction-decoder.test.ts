import * as fs from 'node:fs'
import { join } from 'node:path'
import { expect, spyOn } from 'bun:test'
import { pathValue } from '../../src/files/index.ts'
import { scanSkillJournals } from '../../src/skills/journal-diagnostics.ts'
import { SourceFolders } from '../../src/skills/source-holders.ts'
import { readJournals } from '../../src/skills/recovery/journals.ts'
import {
  type SkillTransaction,
  readTransaction,
  removeJournal,
  transactionRecords,
} from '../../src/skills/transactions/index.ts'
import { homesSupport, skillsSupport, withoutAccess } from '../support/index.ts'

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
  [
    'adoption with a revision',
    { adoption: { ...adoption, revision: '1.0.0' } },
  ],
  [
    'publication with a revision',
    { publication: { ...publication, revision: '1.0.0@main' } },
  ],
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

  fs.writeFileSync(file, JSON.stringify(transaction))
  expect(readTransaction(file, 'record.json')).toEqual(transaction)

  delete transaction.updating
  fs.writeFileSync(file, JSON.stringify(transaction))
  expect(readTransaction(file, 'record.json')).toEqual(transaction)
})

test.each<[string, Record<string, unknown>]>([
  ['a string update flag', { ...staged, updating: 'true' }],
  ['a null update flag', { ...staged, updating: null }],
  ['an update flag on a removal', { ...removal, updating: false }],
  ['a cleanup flag on a removal', { ...removal, cleaning: true }],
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

  fs.writeFileSync(file, JSON.stringify({ ...base, ...fields }))

  expect(() => readTransaction(file, 'record.json')).toThrow(
    'Cannot verify skill transaction record',
  )
})

test.each<[string, Record<string, unknown>]>([
  [
    'a string publication adoption flag',
    { publication: { ...publication, adopted: 'yes' } },
  ],
  ['a missing publication adoption flag', { publication: adoption }],
  [
    'a numeric publication revision',
    { publication: { ...publication, revision: 3 } },
  ],
  [
    'an empty publication revision',
    { publication: { ...publication, revision: '' } },
  ],
  ['a numeric adoption revision', { adoption: { ...adoption, revision: 3 } }],
  ['an empty adoption revision', { adoption: { ...adoption, revision: '' } }],
  [
    'an array as a tree entry digest',
    {
      previous: [
        ...copyTree.slice(0, 1),
        { ...copyTree[1], digest: [pin.sha256] },
      ],
    },
  ],
  [
    'an empty publication source',
    { publication: { ...publication, source: '' } },
  ],
  ['an empty adoption source', { adoption: { ...adoption, source: '' } }],
  ['an empty staging identity', { ...staged, identity: '' }],
  [
    'an empty tree entry identity',
    { previous: [{ ...copyTree[0], identity: '' }, copyTree[1]] },
  ],
  ['both adoption and publication', { adoption, publication }],
  [
    'an in-place publication without a marker',
    {
      ...inPlaceUpdate,
      publication: { ...inPlaceUpdate.publication, tree: copyTree },
    },
  ],
  [
    'an in-place publication whose marker is a folder',
    {
      ...inPlaceUpdate,
      publication: {
        ...inPlaceUpdate.publication,
        tree: [
          ...copyTree,
          { path: '.atlas-skill.json', identity: 'marker', mode: 0o40755 },
        ],
      },
    },
  ],
])('rejects %s at the journal boundary', (_name, fields) => {
  const file = join(fixture(), 'record.json')
  fs.writeFileSync(file, JSON.stringify({ ...base, ...fields }))

  expect(() => readTransaction(file, 'record.json')).toThrow(
    'Cannot verify skill transaction record record.json. Inspect it before running Atlas.',
  )
})

test.each([
  ['empty content', ''],
  ['truncated JSON', '{"name":"review-check"'],
  ['an array', '[]'],
  ['null', 'null'],
  ['a number', '42'],
])('names the transaction file when it contains %s', (_, content) => {
  const file = join(fixture(), 'record.json')
  fs.writeFileSync(file, content)

  expect(() => readTransaction(file, 'record.json')).toThrow(
    'Cannot verify skill transaction record record.json. Inspect it before running Atlas.',
  )
})

test('rejects an invalid UTF-8 byte in a journal identity', () => {
  const file = join(fixture(), 'record.json')
  const text = JSON.stringify({ ...base, identity: 'ab!cd' })
  const bytes = Buffer.from(text)
  bytes[bytes.indexOf('!')] = 0xff
  fs.writeFileSync(file, bytes)

  expect(() => readTransaction(file, 'record.json')).toThrow(
    'Cannot verify skill transaction record record.json. Inspect it before running Atlas.',
  )
})

const command = { scope: 'project', flags: '' } as const
const state = { pins: {} }
const journalName = '00000000-0000-4000-8000-000000000000.json'
type Root = ReturnType<typeof pathValue>

function journalFolder(root: Root): string {
  const folder = join(root.resolved, '.atlas/skill-transactions')
  fs.mkdirSync(folder, { recursive: true })

  return folder
}

function scanForDoctor(root: Root) {
  return scanSkillJournals({
    root,
    command,
    label: (path) => path,
    state,
    readers: () => new Set(),
    loading: new SourceFolders(),
  })
}

const journalScans = [
  ['sync', (root: Root) => readJournals(root, command, state)],
  [
    'doctor',
    (root: Root) => {
      const result = scanForDoctor(root)
      expect(result.syncStops).toBe(false)

      return result.diagnostics
    },
  ],
] as const

test.each(journalScans)(
  '%s skips a journal removed between listing and reading',
  (_, scan) => {
    const root = pathValue(fixture())
    const file = join(journalFolder(root), journalName)
    fs.writeFileSync(file, JSON.stringify(base))

    const files: { readFileSync(path: string): Buffer } = fs
    const read = files.readFileSync

    const spy = spyOn(files, 'readFileSync').mockImplementationOnce((path) => {
      expect(path).toBe(file)
      fs.unlinkSync(file)

      return read(path)
    })

    try {
      expect(scan(root)).toEqual([])
      expect(spy).toHaveBeenCalledWith(file)
    } finally {
      spy.mockRestore()
    }
  },
)

test.each(journalScans)(
  '%s skips an invalid journal name removed after listing',
  (_, scan) => {
    const root = pathValue(fixture())
    const folder = journalFolder(root)
    const file = join(folder, 'extra.json')
    fs.writeFileSync(file, JSON.stringify(base))

    const files: { readdirSync(path: string): string[] } = fs
    const list = files.readdirSync

    const spy = spyOn(files, 'readdirSync').mockImplementation((path) => {
      const names = list(path)

      if (path === folder) {
        expect(names).toContain('extra.json')
        fs.unlinkSync(file)
      }

      return names
    })

    try {
      expect(scan(root)).toEqual([])
      expect(spy).toHaveBeenCalledWith(folder)
    } finally {
      spy.mockRestore()
    }
  },
)

function expectInvalidName(root: Root, file: string): void {
  const message =
    'Invalid skill transaction name .atlas/skill-transactions/extra.json. Inspect it before running Atlas.'

  expect(() => readJournals(root, command, state)).toThrow(message)

  expect(scanForDoctor(root).diagnostics).toContainEqual({
    ok: false,
    level: 'fail',
    file,
    message: `Recorded skill install stops atlas sync. ${message}`,
  })
}

test.skipIf(process.getuid?.() === 0)(
  'sync and doctor reject an existing unreadable journal with an invalid name',
  () => {
    const root = pathValue(fixture())
    const file = join(journalFolder(root), 'extra.json')
    fs.writeFileSync(file, JSON.stringify(base))

    withoutAccess(file, () => expectInvalidName(root, file))
  },
)

test('sync and doctor reject a dangling journal link with an invalid name', () => {
  const root = pathValue(fixture())
  const folder = journalFolder(root)
  const file = join(folder, 'extra.json')
  fs.symlinkSync(join(folder, 'missing.json'), file, 'file')

  expectInvalidName(root, file)
})

test('journal cleanup refuses a listed record removed before it can reread it', () => {
  const root = pathValue(fixture())
  const folder = journalFolder(root)
  const file = join(folder, journalName)
  fs.writeFileSync(file, JSON.stringify(base))
  const [entry] = transactionRecords(root, 'project')
  expect(entry?.record).toBe(file)

  if (entry === undefined) throw new Error('Expected a listed journal.')

  const { record } = entry
  fs.unlinkSync(record)

  const remove = spyOn(fs, 'rmSync')

  try {
    expect(() =>
      removeJournal(root, 'project', { record, transaction: base }),
    ).toThrow(
      `Skill transaction .atlas/skill-transactions/${journalName} changed. Inspect it before running Atlas.`,
    )

    expect(remove).not.toHaveBeenCalled()
  } finally {
    remove.mockRestore()
  }
})

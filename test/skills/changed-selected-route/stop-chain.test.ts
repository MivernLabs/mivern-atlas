import {
  chmodSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import {
  diagnosticRow,
  homesSupport,
  skillsSupport,
} from '../../support/index.ts'
import { syncFailure, targetFixture } from './helpers.ts'
import {
  deferred,
  expectFirstStop,
  holdWriteLock,
  install,
  writeLock,
} from './stop-order.ts'

const { test } = homesSupport
const { run } = skillsSupport
const unixTest = test.skipIf(process.platform === 'win32')

const corrupt =
  '.atlas/skill-transactions/11111111-2222-3333-4444-555555555555.json'

const corruptSecond =
  '.atlas/skill-transactions/33333333-4444-5555-6666-777777777777.json'

const unreadable =
  '.atlas/skill-removals/22222222-3333-4444-5555-666666666666.json'

function writeJournal(root: string, journal: string) {
  mkdirSync(join(root, journal, '..'), { recursive: true })
  writeFileSync(join(root, journal), '{')
}

for (const layout of ['project', 'user', 'unprofiled'] as const) {
  for (const reversed of [false, true]) {
    const order = reversed
      ? 'second destination first'
      : 'first destination first'

    test(`doctor fails one of two routes with one requested path in ${layout} scope, ${order}`, () => {
      const { cwd, root, flags, label } = targetFixture(
        layout === 'project' ? 'project' : 'user',
      )

      install(cwd, 'review-check', flags)

      if (layout === 'unprofiled') rmSync(join(root, '.atlas/atlas.json'))

      const destinations = ['.agents/skills/one', '.agents/skills/two']

      if (reversed) destinations.reverse()

      const path = join(root, '.atlas/skill-installs.json')
      const records = JSON.parse(readFileSync(path, 'utf8'))

      records.skills['review-check'] = destinations.map((destination) => ({
        requested: '.agents/skills/same',
        destination,
      }))

      writeFileSync(path, JSON.stringify(records))

      const message = syncFailure(run(cwd, 'sync', ...flags))

      // Sync stops on the route that its message names.
      const first = message.includes(`${destinations[0]}.`)
        ? destinations[0]
        : destinations[1]

      const requested = label('.agents/skills/same')
      const output = expectFirstStop(cwd, requested, flags)

      expect(output).toMatch(
        diagnosticRow(
          'warn',
          requested,
          `atlas sync stops at ${requested} (destination ${label(first!)}) first. After you fix it, atlas sync stops here.`,
        ),
      )
    })
  }
}

unixTest('doctor names each journal stop behind an invalid atlas.json', () => {
  const { cwd } = targetFixture('project')
  install(cwd, 'review-check')
  writeJournal(cwd, corrupt)
  writeJournal(cwd, unreadable)
  chmodSync(join(cwd, unreadable), 0o000)
  writeFileSync(join(cwd, 'atlas.json'), '{bad')

  try {
    const output = expectFirstStop(cwd, 'atlas.json')

    // The unreadable removal journal comes right after atlas.json, without
    // the prefix its failing line has.
    expect(output).toMatch(deferred(unreadable, 'atlas.json'))
    expect(output).not.toContain('Recorded skill removal stops atlas sync.')
    expect(output).toMatch(deferred(corrupt, unreadable))
  } finally {
    chmodSync(join(cwd, unreadable), 0o644)
  }
})

unixTest(
  'doctor names each journal stop behind an unreadable atlas.lock.json',
  () => {
    const { cwd } = targetFixture('project')
    install(cwd, 'review-check')
    writeJournal(cwd, corrupt)
    writeJournal(cwd, unreadable)
    chmodSync(join(cwd, unreadable), 0o000)
    chmodSync(join(cwd, 'atlas.lock.json'), 0o000)

    try {
      const output = expectFirstStop(cwd, 'atlas.lock.json')
      expect(output).toMatch(deferred(unreadable, 'atlas.lock.json'))
      expect(output).toMatch(deferred(corrupt, unreadable))
    } finally {
      chmodSync(join(cwd, 'atlas.lock.json'), 0o644)
      chmodSync(join(cwd, unreadable), 0o644)
    }
  },
)

test('doctor names each journal stop behind a held write lock', () => {
  const { cwd } = targetFixture('project')
  install(cwd, 'review-check')
  writeJournal(cwd, corrupt)
  writeJournal(cwd, corruptSecond)

  // Sync checks the records in the order its folder listing returns.
  const message = syncFailure(run(cwd, 'sync'))

  const [first, second] = message.includes(corrupt)
    ? [corrupt, corruptSecond]
    : [corruptSecond, corrupt]

  const lock = holdWriteLock(cwd)

  try {
    const output = expectFirstStop(cwd, writeLock)
    expect(output).toMatch(deferred(first, writeLock))
    expect(output).not.toContain('Recorded skill install stops atlas sync.')
    expect(output).toMatch(deferred(second, first))
  } finally {
    lock.release()
  }
})

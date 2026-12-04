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
import { interruptedRecovery } from '../../support/staging-recovery.ts'
import { syncFailure, targetFixture } from './helpers.ts'
import { deferred, expectFirstStop, install } from './stop-order.ts'

const { test } = homesSupport
const { run } = skillsSupport
const unixTest = test.skipIf(process.platform === 'win32')

function recordRoute(base: string, routes: string[], name = 'review-check') {
  const path = join(base, '.atlas/skill-installs.json')
  const records = JSON.parse(readFileSync(path, 'utf8'))

  records.skills[name] = routes.map((requested) => ({
    requested,
    destination: requested,
  }))

  writeFileSync(path, JSON.stringify(records))
}

for (const layout of ['project', 'user'] as const) {
  unixTest(
    `doctor reports a bad route before a staging folder that recovery cannot clean in ${layout} scope`,
    () => {
      const recovery = interruptedRecovery({
        kind: 'removal',
        layout,
        phase: 'cleanup',
      })

      const host = layout === 'user' ? '.claude' : '.agents'
      const route = `${host}/skills/wrong-name`
      recordRoute(recovery.base, [route])
      chmodSync(recovery.stage, 0o500)

      try {
        const shown = layout === 'user' ? `~/${route}` : route
        const output = expectFirstStop(recovery.cwd, shown, recovery.scope)
        const journal = recovery.journal.slice(recovery.base.length + 1)
        const record = layout === 'user' ? `~/${journal}` : journal

        expect(
          syncFailure(run(recovery.cwd, 'sync', ...recovery.scope)),
        ).toContain('Invalid recorded path for skill "review-check"')

        expect(output).toMatch(deferred(record, shown))
      } finally {
        chmodSync(recovery.stage, 0o700)
      }
    },
  )
}

test('doctor names the first of two bad routes on one personal skill', () => {
  const { cwd, root, flags } = targetFixture('user')
  install(cwd, 'beta', flags)
  rmSync(join(root, '.atlas/atlas.json'))

  recordRoute(
    root,
    ['.agents/skills/wrong-one', '.agents/skills/wrong-two'],
    'beta',
  )

  const message = syncFailure(run(cwd, 'sync', ...flags))
  expect(message).toStartWith('Skill "beta" did not sync.')

  const [first, later] = message.includes('wrong-one')
    ? ['~/.agents/skills/wrong-one', '~/.agents/skills/wrong-two']
    : ['~/.agents/skills/wrong-two', '~/.agents/skills/wrong-one']

  const output = expectFirstStop(cwd, first, flags)
  expect(output).toMatch(deferred(later, first))
})

unixTest(
  'doctor reports an unreadable journal before a corrupt journal',
  () => {
    const { cwd } = targetFixture('project')
    install(cwd, 'review-check')

    const corrupt =
      '.atlas/skill-transactions/11111111-2222-3333-4444-555555555555.json'

    const unreadable =
      '.atlas/skill-removals/22222222-3333-4444-5555-666666666666.json'

    for (const journal of [corrupt, unreadable]) {
      mkdirSync(join(cwd, journal, '..'), { recursive: true })
      writeFileSync(join(cwd, journal), '{')
    }

    chmodSync(join(cwd, unreadable), 0o000)

    try {
      const output = expectFirstStop(cwd, unreadable)
      expect(output).toMatch(deferred(corrupt, unreadable))

      // The unreadable journal has one line, and it fails.
      const rows = output
        .split('\n')
        .filter(
          (line) =>
            /^ {2}\S /.test(line) && line.slice(4).startsWith(unreadable),
        )

      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatch(diagnosticRow('fail', unreadable))
    } finally {
      chmodSync(join(cwd, unreadable), 0o644)
    }
  },
)

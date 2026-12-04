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
import { failedRows, namedSkill, targetFixture } from './helpers.ts'
import {
  badRoute,
  deferred,
  expectFirstStop,
  holdWriteLock,
  install,
} from './stop-order.ts'

const { test } = homesSupport
const { success } = skillsSupport
const unixTest = test.skipIf(process.platform === 'win32')

// Without a personal profile, sync runs no guidance check, so it never
// resolves every recorded route. A folder it cannot search stops the skill
// plan that needs it, once.
for (const locked of ['.claude/skills', '.claude/skills/alpha-skill']) {
  unixTest(
    `doctor reports an unsearchable ${locked} once without a personal profile`,
    () => {
      const { cwd, root, flags } = targetFixture('user')
      namedSkill(cwd, 'alpha-skill')

      success(
        cwd,
        'skill',
        'add',
        './alpha-skill',
        '--host',
        'claude',
        ...flags,
      )

      install(cwd, 'beta-skill', flags)
      badRoute(root, 'beta-skill', '.agents/skills/wrong-name')
      rmSync(join(root, '.atlas/atlas.json'))
      chmodSync(join(root, locked), 0o000)

      try {
        const alpha = '~/.claude/skills/alpha-skill/SKILL.md'
        const output = expectFirstStop(cwd, alpha, flags)
        expect(failedRows(output)).toHaveLength(1)
        expect(output).not.toMatch(diagnosticRow('warn', alpha))
        expect(output).toMatch(deferred('~/.agents/skills/wrong-name', alpha))
      } finally {
        chmodSync(join(root, locked), 0o755)
      }

      expectFirstStop(cwd, '~/.agents/skills/wrong-name', flags)
    },
  )
}

unixTest(
  'doctor names a blocked install before an unsearchable retiring copy without a personal profile',
  () => {
    const { cwd, root, flags } = targetFixture('user')
    install(cwd, 'review-check', flags)
    rmSync(join(root, '.atlas/atlas.json'))
    const selections = join(root, '.atlas/atlas.skills.json')
    const state = JSON.parse(readFileSync(selections, 'utf8'))
    state.skills['review-check'].hosts = ['claude']
    writeFileSync(selections, JSON.stringify(state))
    mkdirSync(join(root, '.claude/skills'), { recursive: true })
    writeFileSync(join(root, '.claude/skills/review-check'), 'blocks\n')
    const retiring = join(root, '.agents/skills/review-check')
    chmodSync(retiring, 0o000)
    const lock = holdWriteLock(root)

    try {
      const writeLock = '~/.atlas/.write-lock'
      const target = '~/.claude/skills/review-check'
      const output = expectFirstStop(cwd, writeLock, flags)
      expect(output).toMatch(deferred(target, writeLock))
      expect(output).toMatch(deferred('~/.agents/skills/review-check', target))
    } finally {
      lock.release()
      chmodSync(retiring, 0o755)
    }
  },
)

// Two skills need one folder that sync cannot read, and one fix clears it
// for both. Behind an earlier stop, doctor reports it once, whether sync
// names the folder, as on macOS, or each skill's path, as on Linux.
unixTest(
  'doctor reports one unreadable host folder once for two skills behind a held write lock without a personal profile',
  () => {
    const { cwd, root, flags } = targetFixture('user')

    for (const name of ['alpha-skill', 'gamma-skill']) {
      namedSkill(cwd, name)
      success(cwd, 'skill', 'add', `./${name}`, '--host', 'claude', ...flags)
    }

    rmSync(join(root, '.atlas/atlas.json'))
    const folder = join(root, '.claude/skills')
    chmodSync(folder, 0o000)
    const lock = holdWriteLock(root)

    try {
      const writeLock = '~/.atlas/.write-lock'
      const output = expectFirstStop(cwd, writeLock, flags)
      const alpha = '~/.claude/skills/alpha-skill/SKILL.md'
      const gamma = '~/.claude/skills/gamma-skill/SKILL.md'
      expect(output).toMatch(deferred(alpha, writeLock))
      expect(output).not.toMatch(diagnosticRow('warn', gamma))
    } finally {
      lock.release()
      chmodSync(folder, 0o755)
    }
  },
)

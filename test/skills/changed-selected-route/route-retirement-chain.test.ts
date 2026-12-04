import {
  chmodSync,
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { homesSupport, skillsSupport } from '../../support/index.ts'
import { namedSkill, targetFixture } from './helpers.ts'
import {
  badRoute,
  deferred,
  editSection,
  expectFirstStop,
  holdWriteLock,
  install,
  writeLock,
} from './stop-order.ts'

const { test } = homesSupport
const { success } = skillsSupport
const unixTest = test.skipIf(process.platform === 'win32')

// alpha-skill installs to .claude/skills, which sync cannot search, and
// beta-skill records a route that sync cannot decode.
function alphaBeforeBeta(cwd: string, root: string, flags: string[]) {
  namedSkill(cwd, 'alpha-skill')
  success(cwd, 'skill', 'add', './alpha-skill', '--host', 'claude', ...flags)
  install(cwd, 'beta-skill', flags)
  badRoute(root, 'beta-skill', '.agents/skills/wrong-name')
  chmodSync(join(root, '.claude/skills'), 0o000)

  return () => chmodSync(join(root, '.claude/skills'), 0o755)
}

for (const scope of ['project', 'user'] as const) {
  unixTest(
    `doctor follows sync's record order for an unsearchable route before a bad route in ${scope} scope`,
    () => {
      const { cwd, root, flags, label } = targetFixture(scope)
      const restore = alphaBeforeBeta(cwd, root, flags)

      try {
        const alpha = label('.claude/skills/alpha-skill/SKILL.md')
        const output = expectFirstStop(cwd, alpha, flags)

        expect(output).toMatch(
          deferred(label('.agents/skills/wrong-name'), alpha),
        )
      } finally {
        restore()
      }
    },
  )
}

unixTest(
  "doctor follows sync's record order for routes behind a held write lock",
  () => {
    const { cwd, root } = targetFixture('project')
    const restore = alphaBeforeBeta(cwd, root, [])
    const lock = holdWriteLock(cwd)

    try {
      const alpha = '.claude/skills/alpha-skill/SKILL.md'
      const output = expectFirstStop(cwd, writeLock)
      expect(output).toMatch(deferred(alpha, writeLock))
      expect(output).toMatch(deferred('.agents/skills/wrong-name', alpha))
    } finally {
      lock.release()
      restore()
    }
  },
)

// review-check moves from codex to claude. A file blocks its new folder, and
// sync cannot read its old copy, which it retires.
function blockedMove(cwd: string) {
  install(cwd, 'review-check')
  const path = join(cwd, 'atlas.skills.json')
  const state = JSON.parse(readFileSync(path, 'utf8'))
  state.skills['review-check'].hosts = ['claude']
  writeFileSync(path, JSON.stringify(state))
  mkdirSync(join(cwd, '.claude/skills'), { recursive: true })
  writeFileSync(join(cwd, '.claude/skills/review-check'), 'blocks\n')
  const retiring = join(cwd, '.agents/skills/review-check/SKILL.md')
  chmodSync(retiring, 0o000)

  return () => chmodSync(retiring, 0o644)
}

const target = '.claude/skills/review-check'
const retired = '.agents/skills/review-check/SKILL.md'

unixTest(
  "doctor names a skill's blocked target before its retirement behind edited guidance",
  () => {
    const { cwd } = targetFixture('project')
    const restore = blockedMove(cwd)
    editSection(join(cwd, 'AGENTS.md'))
    const lock = holdWriteLock(cwd)

    try {
      const output = expectFirstStop(cwd, writeLock)
      expect(output).toMatch(deferred('AGENTS.md', writeLock))
      expect(output).toMatch(deferred(target, 'AGENTS.md'))
      expect(output).toMatch(deferred(retired, target))
    } finally {
      lock.release()
      restore()
    }
  },
)

unixTest(
  "doctor names a skill's retirement before a later skill's blocked target",
  () => {
    const { cwd } = targetFixture('project')
    const restore = blockedMove(cwd)
    install(cwd, 'second-skill')
    const second = join(cwd, '.agents/skills/second-skill')
    rmSync(second, { recursive: true })
    writeFileSync(second, 'blocks\n')

    try {
      const output = expectFirstStop(cwd, target)
      expect(output).toMatch(deferred(retired, target))

      expect(output).toMatch(
        deferred('.agents/skills/second-skill/SKILL.md', retired),
      )
    } finally {
      restore()
    }
  },
)

test('doctor names a legacy guidance folder before edited guidance', () => {
  const { cwd } = targetFixture('project')
  mkdirSync(join(cwd, '.atlas/AGENTS.md'))
  editSection(join(cwd, 'AGENTS.md'))
  const lock = holdWriteLock(cwd)

  try {
    const output = expectFirstStop(cwd, writeLock)
    expect(output).toMatch(deferred('.atlas/AGENTS.md', writeLock))
    expect(output).toMatch(deferred('AGENTS.md', '.atlas/AGENTS.md'))
  } finally {
    lock.release()
  }

  expectFirstStop(cwd, '.atlas/AGENTS.md')
})

unixTest(
  'doctor labels a linked target by its SKILL.md behind its own bad route',
  () => {
    const { cwd, root, flags, label } = targetFixture('user')
    install(cwd, 'plan-skill', flags)
    const copy = join(root, '.agents/skills/plan-skill')
    const outside = join(root, '..', 'outside-plan-skill')
    cpSync(copy, outside, { recursive: true })
    rmSync(copy, { recursive: true })
    symlinkSync(outside, copy, 'dir')
    badRoute(root, 'plan-skill', '.agents/skills/wrong-second')

    const route = label('.agents/skills/wrong-second')
    const output = expectFirstStop(cwd, route, flags)

    expect(output).toMatch(
      deferred(label('.agents/skills/plan-skill/SKILL.md'), route),
    )
  },
)

// Sync stops on the bad route first, then on the skill's blocked install,
// then on its unreadable retiring copy, whose record is still valid.
for (const [scope, profile] of [
  ['project', true],
  ['user', true],
  ['user', false],
] as const) {
  unixTest(
    `doctor names a blocked install before a retirement behind the same skill's bad route in ${scope} scope${profile ? '' : ' without a profile'}`,
    () => {
      const { cwd, root, flags, label } = targetFixture(scope)
      namedSkill(cwd, 'review-check')

      success(
        cwd,
        'skill',
        'add',
        './review-check',
        '--host',
        'codex',
        '--host',
        'claude',
        ...flags,
      )

      if (!profile) rmSync(join(root, '.atlas/atlas.json'))

      const selections = join(
        root,
        scope === 'user' ? '.atlas/atlas.skills.json' : 'atlas.skills.json',
      )

      const state = JSON.parse(readFileSync(selections, 'utf8'))
      state.skills['review-check'].hosts = ['codex']
      writeFileSync(selections, JSON.stringify(state))
      const live = join(root, '.agents/skills/review-check')
      rmSync(live, { recursive: true })
      writeFileSync(live, 'blocks\n')
      const retiring = join(root, '.claude/skills/review-check/SKILL.md')
      chmodSync(retiring, 0o000)
      badRoute(root, 'review-check', '.agents/skills/wrong-name')

      try {
        const route = label('.agents/skills/wrong-name')
        const output = expectFirstStop(cwd, route, flags)

        const blocked = output.match(
          /^ {2}! (\S*\.agents\/skills\/review-check\S*)/m,
        )

        expect(blocked).not.toBeNull()
        expect(output).toMatch(deferred(blocked![1]!, route))

        expect(output).toMatch(
          deferred(label('.claude/skills/review-check/SKILL.md'), blocked![1]!),
        )
      } finally {
        chmodSync(retiring, 0o644)
      }
    },
  )
}

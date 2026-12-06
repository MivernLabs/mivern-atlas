import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { commandWord, pathValue, portablePath } from '../../src/files/index.ts'
import { retirementCheck } from '../../src/skills/retirement/index.ts'
import { SkillState } from '../../src/skills/state/index.ts'
import { targetDiagnostics } from '../../src/skills/sync-advice.ts'
import { checkoutCommands } from '../support/checkout.ts'
import { test } from '../support/homes.ts'
import { fixture, put } from '../support/personal-profile.ts'
import { nestedSource } from '../support/source-routes.ts'

const skill =
  '---\nname: checkout\ndescription: Fixture.\n---\n\nPinned contents.\n'

const crlf = skill.replaceAll('\n', '\r\n')
const headline = 'Skill "checkout" differs from its lock only in line endings.'
const deletePattern = /(?:\brm -r\b|\bRemove-Item\b|Get-Item -LiteralPath)/

const gitUnknown =
  'Atlas could not check whether the copy is inside a Git work tree. Atlas prints no delete command.'

function installProjectCopy() {
  const root = fixture()
  const { run, success, git } = checkoutCommands()
  const source = join(root, 'source/SKILL.md')
  const copy = join(root, '.agents/skills/checkout')

  put(source, skill)
  success(root, 'init')
  success(root, 'skill', 'add', './source', '--host', 'codex')

  return { root, source, copy, run, success, git }
}

test('a redirected Git work tree with a tracked personal copy gets words-only advice and a quoted home rerun', () => {
  const root = fixture()
  const home = join(fixture(), 'custom home')
  const depot = join(home, '.dotfiles')
  const source = join(home, 'source')
  const flags = ['--scope', 'user', '--home', home]
  const { success, git } = checkoutCommands(home)

  mkdirSync(join(home, '.claude'), { recursive: true })
  put(join(source, 'SKILL.md'), skill)
  success(root, 'init', ...flags)
  success(root, 'skill', 'add', source, '--host', 'claude', ...flags)
  git(home, 'init', '--bare', depot)

  const redirected = checkoutCommands(home, {
    GIT_DIR: depot,
    GIT_WORK_TREE: home,
  })

  const route = '.claude/skills/checkout/SKILL.md'
  redirected.git(home, 'add', '-f', route)
  expect(redirected.git(home, 'ls-files', '--', route).trim()).toBe(route)
  writeFileSync(join(home, route), crlf)

  for (const command of ['sync', 'doctor']) {
    const result = redirected.run(root, command, ...flags)

    expect(result.code).toBe(1)
    expect(result.output).toContain(headline)
    expect(result.output).not.toMatch(deletePattern)
    expect(result.output).toContain(gitUnknown)

    expect(result.output).toContain(
      'Restore the pinned bytes from the original source.',
    )

    expect(result.output).toContain(
      `Then run atlas sync --scope user --home ${commandWord(portablePath(home))}.`,
    )
  }
})

test('a CRLF copy with an older marker hash gets no delete command', () => {
  const { root, source, copy, run, success } = installProjectCopy()
  const marker = join(copy, '.atlas-skill.json')
  const oldMarker = readFileSync(marker)

  writeFileSync(source, skill + '\nNew content.\n')
  success(root, 'skill', 'update', 'checkout')
  writeFileSync(marker, oldMarker)
  writeFileSync(join(copy, 'SKILL.md'), crlf)

  for (const command of ['sync', 'doctor']) {
    const result = run(root, command)

    expect(result.code).toBe(1)
    expect(result.output).toContain(headline)

    expect(result.output).toContain(
      "Atlas prints no delete command because the copy's recorded hash does not match the current lock.",
    )

    expect(result.output).not.toMatch(deletePattern)
  }
})

test('sync and doctor keep a CRLF copy that holds a selected source without a pin', () => {
  const { cwd, copy, source } = nestedSource()
  const { run } = checkoutCommands()
  const lock = join(cwd, 'atlas.skills.lock.json')
  const pins = JSON.parse(readFileSync(lock, 'utf8'))
  delete pins.skills['nested-check']
  writeFileSync(lock, JSON.stringify(pins))
  const file = join(copy, 'SKILL.md')
  writeFileSync(file, readFileSync(file, 'utf8').replaceAll('\n', '\r\n'))

  const hold =
    'This folder may hold the source of the selected skill "nested-check". Leave it in place.'

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)

  expect(sync.output).toContain(
    'Missing or stale lock for skill "nested-check".',
  )

  expect(sync.output).toContain(hold)
  expect(sync.output).not.toMatch(deletePattern)

  const doctor = run(cwd, 'doctor', '--json')
  expect(doctor.code).toBe(1)

  expect(JSON.parse(doctor.output)).toContainEqual(
    expect.objectContaining({
      file: '.agents/skills/review-check/SKILL.md',
      level: 'warn',
      message: expect.stringContaining(
        'Skill "review-check" differs from its lock only in line endings.',
      ),
      next: expect.arrayContaining([hold]),
    }),
  )

  expect(doctor.output).not.toMatch(deletePattern)
  expect(readFileSync(source, 'utf8')).toContain('name: nested-check')
})

test('an untracked CRLF copy inside Git gets the Git restore steps', () => {
  const { root, copy, run, git } = installProjectCopy()
  git(root, 'init', '--quiet')
  expect(git(root, 'ls-files', '--', '.agents/skills/checkout')).toBe('')
  writeFileSync(join(copy, 'SKILL.md'), crlf)

  for (const command of ['sync', 'doctor']) {
    const result = run(root, command)

    expect(result.code).toBe(1)
    expect(result.output).toContain(headline)
    expect(result.output).toContain('/.agents/skills/checkout/** -text')

    expect(result.output).toContain(
      'git --literal-pathspecs restore --worktree',
    )

    expect(result.output).not.toMatch(deletePattern)
  }
})

test.each(['one', 'two', 'one recorded and one unrecorded'])(
  'doctor JSON keeps recovery fields for %s CRLF copies',
  (scenario) => {
    const { root, copy, run, success } = installProjectCopy()
    const names = ['checkout']
    writeFileSync(join(copy, 'SKILL.md'), crlf)

    if (scenario !== 'one') {
      const other = skill.replace('name: checkout', 'name: second')
      put(join(root, 'other/SKILL.md'), other)
      success(root, 'skill', 'add', './other', '--host', 'codex')

      writeFileSync(
        join(root, '.agents/skills/second/SKILL.md'),
        other.replaceAll('\n', '\r\n'),
      )

      names.push('second')
    }

    if (scenario === 'one recorded and one unrecorded') {
      const installs = join(root, '.atlas/skill-installs.json')
      const records = JSON.parse(readFileSync(installs, 'utf8'))
      delete records.skills.second
      writeFileSync(installs, JSON.stringify(records))
      const lock = join(root, 'atlas.skills.lock.json')
      const pins = JSON.parse(readFileSync(lock, 'utf8'))
      delete pins.skills.second.paths
      writeFileSync(lock, JSON.stringify(pins))
    }

    const result = run(root, 'doctor', '--json')
    expect(result.code).toBe(1)
    const diagnostics = JSON.parse(result.output)

    for (const [index, name] of names.entries()) {
      const shown = `.agents/skills/${name}`
      const message = `Skill "${name}" differs from its lock only in line endings.`

      expect(diagnostics).toContainEqual(
        expect.objectContaining({
          file: `${shown}/SKILL.md`,
          level: index === 0 ? 'fail' : 'warn',
          message:
            index === 0
              ? message
              : `atlas sync stops at .agents/skills/checkout/SKILL.md first. After you fix it, atlas sync stops here. ${message}`,
          why: `Atlas found the difference in the installed copy at ${shown}.`,
          next:
            name === 'second' && scenario === 'one recorded and one unrecorded'
              ? [
                  'Atlas prints no delete command because this machine has no record that Atlas created it.',
                  'Restore the pinned bytes from the original source.',
                  'Then run atlas sync.',
                ]
              : [expect.stringMatching(deletePattern), 'Then run atlas sync.'],
        }),
      )
    }

    if (scenario === 'two') {
      const colored = checkoutCommands(fixture(), { NO_COLOR: '' }).run(
        root,
        'doctor',
        '--color',
      )

      const warning = colored.output
        .split('\n')
        .find((line) =>
          line.includes(
            'Skill "second" differs from its lock only in line endings.',
          ),
        )

      expect(warning).toContain('\x1b[33m')
      expect(warning).not.toContain('\x1b[31m')
    }
  },
)

test('a CRLF copy blocking retirement gives the warning a headline and keeps recovery on the target line', () => {
  const { root, copy, run, success } = installProjectCopy()
  success(root, 'skill', 'add', './source', '--host', 'claude')
  const live = '.claude/skills/checkout'
  writeFileSync(join(root, live, 'SKILL.md'), crlf)
  const manifest = join(root, 'atlas.skills.json')
  const selections = JSON.parse(readFileSync(manifest, 'utf8'))
  selections.skills.checkout.hosts = ['claude']
  writeFileSync(manifest, JSON.stringify(selections))

  const location = pathValue(root)
  const state = new SkillState(location, 'project').read()

  const retirement = retirementCheck({
    root: location,
    scope: 'project',
    flags: '',
    state,
    legacyPins: state.pins,
    profile: false,
    targetAdvice: targetDiagnostics({ syncStops: false }),
  })

  expect(retirement.retire('checkout', copy)).toMatchObject({
    blocked: { requested: join(root, live), message: headline },
  })

  const result = run(root, 'doctor', '--json')
  expect(result.code).toBe(1)
  const diagnostics = JSON.parse(result.output)

  expect(diagnostics).toContainEqual(
    expect.objectContaining({
      file: `${live}/SKILL.md`,
      level: 'fail',
      message: headline,
      next: [expect.stringMatching(deletePattern), 'Then run atlas sync.'],
    }),
  )

  expect(diagnostics).toContainEqual(
    expect.objectContaining({
      file: '.agents/skills/checkout/.atlas-skill.json',
      level: 'warn',
      message: expect.stringContaining(
        `atlas sync stops at ${live}/SKILL.md first.`,
      ),
    }),
  )

  expect(result.output.match(/Then run atlas sync\./g)).toHaveLength(1)

  expect(
    result.output.match(new RegExp(deletePattern.source, 'g')),
  ).toHaveLength(1)
})

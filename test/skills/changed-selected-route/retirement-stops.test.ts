import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import { takeLock } from '../../../src/files/index.ts'
import {
  withoutAccess,
  diagnosticRow,
  homesSupport,
  skillsSupport,
} from '../../support/index.ts'
import { failedRows, initUserHome, namedSkill, syncFailure } from './helpers.ts'

const { test } = homesSupport
const { fixture, run, success } = skillsSupport
const skipAccess = process.getuid?.() === 0

function hosts(manifest: string, name: string, selected: string[]) {
  const state = JSON.parse(readFileSync(manifest, 'utf8'))
  state.skills[name].hosts = selected
  writeFileSync(manifest, JSON.stringify(state))
}

function add(cwd: string, name: string, host: string, flags: string[] = []) {
  namedSkill(cwd, name)
  success(cwd, 'skill', 'add', `./${name}`, '--host', host, ...flags)
}

function assertFirstStop(cwd: string, flags: string[], path: string) {
  const sync = run(cwd, 'sync', ...flags)
  const doctor = run(cwd, 'doctor', ...flags)
  const message = syncFailure(sync)

  expect([sync.code, doctor.code]).toEqual([1, 1])
  expect(failedRows(doctor.stdout)).toHaveLength(1)
  expect(doctor.stdout).toMatch(diagnosticRow('fail', path, message))

  return doctor.stdout
}

for (const earlier of ['lock', 'target'] as const) {
  test.skipIf(skipAccess)(
    `doctor defers unreadable retirement behind a ${earlier}`,
    () => {
      const cwd = fixture()
      success(cwd, 'init')
      add(cwd, 'first-skill', 'codex')
      add(cwd, 'second-skill', 'codex')
      hosts(join(cwd, 'atlas.skills.json'), 'second-skill', ['claude'])

      const blocked = '.agents/skills/first-skill'
      const retiring = '.agents/skills/second-skill/SKILL.md'
      const lockFile = '.atlas/.write-lock'
      let held: ReturnType<typeof takeLock> | undefined

      if (earlier === 'lock') {
        held = takeLock(join(cwd, lockFile), () => new Error('held'))
      } else {
        renameSync(join(cwd, blocked), join(cwd, 'first-aside'))
        mkdirSync(join(cwd, blocked))
      }

      withoutAccess(join(cwd, retiring), () => {
        try {
          const output = assertFirstStop(
            cwd,
            [],
            earlier === 'lock' ? lockFile : `${blocked}/SKILL.md`,
          )

          const prefix =
            earlier === 'lock'
              ? `atlas sync stops at ${lockFile} first.`
              : `atlas sync stops at ${blocked}/SKILL.md first.`

          expect(output).toMatch(diagnosticRow('warn', retiring, prefix))
        } finally {
          held?.release()
        }

        if (earlier === 'target')
          renameSync(join(cwd, blocked), join(cwd, 'obstruction-aside'))

        assertFirstStop(cwd, [], retiring)
      })
    },
  )

  test.skipIf(process.platform === 'win32')(
    `doctor defers a looping retired route behind a ${earlier}`,
    () => {
      const { cwd, root, flags } = initUserHome(['codex', 'claude'])
      add(cwd, 'first-skill', 'codex', flags)
      add(cwd, 'second-skill', 'claude', flags)
      hosts(join(root, '.atlas/atlas.skills.json'), 'second-skill', ['codex'])
      rmSync(join(root, '.atlas/atlas.json'))

      const blocked = '.agents/skills/first-skill'
      const retired = '.claude/skills/second-skill'
      const loop = join(root, '.claude/skills')
      const aside = join(root, 'claude-aside')
      renameSync(loop, aside)
      symlinkSync(loop, loop, 'dir')

      const lockFile = '.atlas/.write-lock'
      let held: ReturnType<typeof takeLock> | undefined

      if (earlier === 'lock') {
        held = takeLock(join(root, lockFile), () => new Error('held'))
      } else {
        renameSync(join(root, blocked), join(root, 'first-aside'))
        mkdirSync(join(root, blocked))
      }

      try {
        const output = assertFirstStop(
          cwd,
          flags,
          earlier === 'lock' ? `~/${lockFile}` : `~/${blocked}/SKILL.md`,
        )

        const warning = output
          .split('\n')
          .find(
            (line) =>
              line.includes(`~/${retired}`) && line.includes('stops here'),
          )

        expect(warning).toContain('ELOOP')
      } finally {
        held?.release()
      }

      if (earlier === 'target')
        renameSync(join(root, blocked), join(root, 'obstruction-aside'))

      const sync = run(cwd, 'sync', ...flags)
      const doctor = run(cwd, 'doctor', ...flags)
      expect([sync.code, doctor.code]).toEqual([1, 1])
      expect(failedRows(doctor.stdout)).toHaveLength(1)
      expect(failedRows(doctor.stdout)[0]).toContain(syncFailure(sync))

      rmSync(loop)
      renameSync(aside, loop)
    },
  )
}

test.skipIf(skipAccess)(
  'doctor fails the first retirement and warns about a later blocked install',
  () => {
    const cwd = fixture()
    success(cwd, 'init')
    add(cwd, 'first-skill', 'codex')
    add(cwd, 'second-skill', 'codex')
    hosts(join(cwd, 'atlas.skills.json'), 'first-skill', ['claude'])

    const retiring = '.agents/skills/first-skill'
    const later = '.agents/skills/second-skill'
    renameSync(join(cwd, later), join(cwd, 'later-aside'))
    mkdirSync(join(cwd, later))

    withoutAccess(join(cwd, retiring, 'SKILL.md'), () => {
      const output = assertFirstStop(cwd, [], `${retiring}/SKILL.md`)

      expect(output).toMatch(
        diagnosticRow(
          'warn',
          `${later}/SKILL.md`,
          `atlas sync stops at ${retiring}/SKILL.md first. After you fix it, atlas sync stops here.`,
        ),
      )
    })

    assertFirstStop(cwd, [], `${later}/SKILL.md`)
  },
)

test('doctor names the earlier target when it defers retiring an intact copy', () => {
  const cwd = fixture()
  success(cwd, 'init')
  add(cwd, 'first-skill', 'codex')
  add(cwd, 'second-skill', 'codex')
  hosts(join(cwd, 'atlas.skills.json'), 'second-skill', ['claude'])

  const blocked = '.agents/skills/first-skill'
  renameSync(join(cwd, blocked), join(cwd, 'first-aside'))
  mkdirSync(join(cwd, blocked))

  const output = assertFirstStop(cwd, [], `${blocked}/SKILL.md`)

  expect(output).toContain(
    `atlas sync stops at ${blocked}/SKILL.md first. After you fix it, atlas sync moves or removes it.`,
  )
})

for (const earlier of ['lock', 'guidance'] as const) {
  test(`doctor defers a missing skill pin behind ${earlier}`, () => {
    const cwd = fixture()
    success(cwd, 'init')
    add(cwd, 'review-check', 'codex')
    rmSync(join(cwd, 'atlas.skills.lock.json'))

    const stop = earlier === 'lock' ? '.atlas/.write-lock' : 'AGENTS.md'
    const path = join(cwd, stop)
    const guidance = readFileSync(join(cwd, 'AGENTS.md'), 'utf8')

    const held =
      earlier === 'lock' ? takeLock(path, () => new Error('held')) : undefined

    if (!held)
      writeFileSync(
        path,
        guidance.replace(
          '<!-- atlas:end -->',
          'Local edit\n<!-- atlas:end -->',
        ),
      )

    try {
      const output = assertFirstStop(cwd, [], stop)

      expect(output).toMatch(
        diagnosticRow(
          'warn',
          'atlas.skills.lock.json',
          `atlas sync stops at ${stop} first. After you fix it, atlas sync stops here. Skill "review-check" did not sync. Missing or stale lock`,
        ),
      )
    } finally {
      if (held) held.release()
      else writeFileSync(path, guidance)
    }

    assertFirstStop(cwd, [], 'atlas.skills.lock.json')
  })
}

test.skipIf(skipAccess)(
  'doctor fails on an unreadable source before reinstalling an uncached missing copy',
  () => {
    const cwd = fixture()
    success(cwd, 'init')
    add(cwd, 'review-check', 'codex')
    const copy = '.agents/skills/review-check'
    renameSync(join(cwd, copy), join(cwd, 'copy-aside'))
    rmSync(join(cwd, '.atlas/skill-cache'), { recursive: true })

    withoutAccess(join(cwd, 'review-check/SKILL.md'), () => {
      const output = assertFirstStop(cwd, [], 'atlas.skills.json')
      expect(output).toMatch(diagnosticRow('warn', `${copy}/SKILL.md`))

      expect(output).toContain(
        'atlas sync stops at atlas.skills.json first. After you fix it, atlas sync reinstalls it there.',
      )
    })

    const doctor = run(cwd, 'doctor')
    expect(doctor.code).toBe(0)
    expect(doctor.stdout).toContain('atlas sync reinstalls it there.')
  },
)

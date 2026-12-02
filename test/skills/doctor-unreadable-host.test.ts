import { join } from 'node:path'
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { type Diagnostic } from '../../src/project/index.ts'
import {
  deniedError,
  homesSupport,
  skillsSupport,
  withoutAccess,
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, homeFixture, localSkill, run, interrupt, instructions } =
  skillsSupport

// Root reads every folder, and Windows ignores mode bits.
const skipPermissions = process.getuid?.() === 0 || process.platform === 'win32'

const unreadable =
  'Atlas cannot list or search this folder. Doctor skipped it while scanning for staging folders, leftover skill copies, and duplicate skills.'

// Doctor finishes its checks, names the folder it cannot read once and
// shows no raw permission error.
function expectSkipped(output: { stdout: string; stderr: string }) {
  expect(output.stderr).toBe('')
  expect(output.stdout).not.toContain(deniedError.code)
  expect(output.stdout).toContain('atlas.json')
  expect(output.stdout.split(unreadable)).toHaveLength(2)
}

// A personal profile whose ~/.agents/skills leads to ~/held, a folder that
// holds a skill folder.
function linkedProfile() {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  mkdirSync(join(home, '.atlas'))

  writeFileSync(
    join(home, '.atlas/atlas.json'),
    JSON.stringify({ schema: 1, hosts: ['codex'], packs: {} }),
  )

  const held = join(home, 'held')
  mkdirSync(join(held, 'review-check'), { recursive: true })
  writeFileSync(join(held, 'review-check/SKILL.md'), instructions)
  mkdirSync(join(home, '.agents'), { recursive: true })
  symlinkSync(held, join(home, '.agents/skills'), 'dir')

  return { cwd, home, scope, held }
}

test.skipIf(skipPermissions)(
  'doctor skips a linked personal host folder it may list but not search',
  () => {
    const { cwd, scope, held } = linkedProfile()
    chmodSync(held, 0o444)

    try {
      expectSkipped(run(cwd, 'doctor', ...scope))
    } finally {
      chmodSync(held, 0o755)
    }
  },
)

test.skipIf(skipPermissions)(
  'doctor skips a linked personal host folder it may not list',
  () => {
    const { cwd, scope, held } = linkedProfile()

    withoutAccess(held, () => expectSkipped(run(cwd, 'doctor', ...scope)))
  },
)

test.skipIf(skipPermissions)(
  'doctor skips a plain personal host folder it may not list',
  () => {
    const { cwd, home, scope } = linkedProfile()
    const skills = join(home, '.agents/skills')
    unlinkSync(skills)
    mkdirSync(skills)

    withoutAccess(skills, () => expectSkipped(run(cwd, 'doctor', ...scope)))
  },
)

// A first install stopped before it recorded its staging folder's
// identity, and the user then made the host skill folder unreadable. Sync
// drops the record with the advice for a staging path it cannot read, and
// doctor gives that advice too.
test.skipIf(skipPermissions)(
  'doctor skips a project host folder it may not list',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    expect(run(cwd, 'init').code).toBe(0)

    interrupt(
      cwd,
      'installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { afterStaging: () => process.exit(75) })',
    )

    const base = join(cwd, '.agents/skills')

    const [stage] = readdirSync(base).filter((name) =>
      name.startsWith('.atlas-staging-'),
    )

    expect(stage).toBeDefined()

    withoutAccess(base, () => {
      const doctor = run(cwd, 'doctor')
      expectSkipped(doctor)

      expect(doctor.stdout).toContain(
        "Recorded skill install stopped before it recorded its staging folder's identity.",
      )

      expect(doctor.stdout).toContain(`.agents/skills/${stage!}`)

      const sync = run(cwd, 'sync')
      expect(sync.code).toBe(0)
      expect(sync.stderr).not.toContain(deniedError.code)
    })
  },
)

// A project review-check copy for Codex.
function codexProject() {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  return cwd
}

test.skipIf(skipPermissions)(
  'doctor keeps the recorded copy and scan rows when .agents cannot be searched',
  () => {
    const cwd = codexProject()

    withoutAccess(join(cwd, '.agents'), () => {
      const sync = run(cwd, 'sync', '--dry-run')
      const doctor = run(cwd, 'doctor', '--json')
      expect(sync.code).toBe(1)
      expect(doctor.code).toBe(1)
      expect(doctor.stderr).toBe('')

      const message = sync.stderr
        .trim()
        .split('\n', 1)[0]!
        .replace(/^\S+\s+/, '')

      expect(message).toContain('Atlas cannot resolve skill path')

      const rows = JSON.parse(doctor.stdout) as Diagnostic[]

      expect(
        rows.filter(
          ({ file, level }) =>
            file.startsWith('.agents/') ||
            file === '.agents' ||
            (file === 'skills' && level === 'fail'),
        ),
      ).toEqual([
        {
          ok: false,
          level: 'fail',
          file: '.agents/skills/review-check/SKILL.md',
          message,
        },
        {
          ok: true,
          level: 'warn',
          file: '.agents/skills',
          message: unreadable,
        },
        {
          ok: true,
          level: 'warn',
          file: '.agents',
          message:
            'Atlas cannot list or search this folder. Doctor skipped it while scanning for staging folders.',
        },
      ])
    })
  },
)

// Only the duplicate scan reads Cursor's .cursor/skills, so doctor names
// that folder once, with that scan alone.
test.skipIf(skipPermissions)(
  'doctor names a folder that only the duplicate scan skipped',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    expect(run(cwd, 'init').code).toBe(0)

    expect(
      run(cwd, 'skill', 'add', './review-check', '--host', 'cursor').code,
    ).toBe(0)

    const cursor = join(cwd, '.cursor/skills')
    mkdirSync(cursor, { recursive: true })

    withoutAccess(cursor, () => {
      const doctor = run(cwd, 'doctor')
      expect(doctor.stderr).toBe('')
      expect(doctor.stdout).toContain('.cursor/skills')

      const line =
        'Atlas cannot list or search this folder. Doctor skipped it while scanning for duplicate skills.'

      expect(doctor.stdout.split(line)).toHaveLength(2)
      expect(doctor.stdout).not.toContain(unreadable)
    })
  },
)

// Atlas may search .agents but not list it. Only the staging scan lists
// that folder, so doctor's line names that scan alone. Atlas still reads
// .agents/skills, so doctor names no other folder.
test.skipIf(skipPermissions)(
  'doctor names only the scans that skipped a folder',
  () => {
    const cwd = codexProject()
    const agents = join(cwd, '.agents')
    chmodSync(agents, 0o311)

    try {
      const doctor = run(cwd, 'doctor')
      expect(doctor.stderr).toBe('')

      const line =
        'Atlas cannot list or search this folder. Doctor skipped it while scanning for staging folders.'

      expect(doctor.stdout.split(line)).toHaveLength(2)
      expect(doctor.stdout).not.toContain(unreadable)
    } finally {
      chmodSync(agents, 0o755)
    }
  },
)

// A readable file at .cursor/skills holds no skills, so doctor skips it
// without a warning, as before it named skipped folders. A file has no
// search permission, which doctor must not report as a folder it cannot
// search.
test('doctor skips a file at a host skill folder path without a warning', () => {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'cursor').code,
  ).toBe(0)

  mkdirSync(join(cwd, '.cursor'), { recursive: true })
  writeFileSync(join(cwd, '.cursor/skills'), 'Notes.\n', { mode: 0o644 })

  const doctor = run(cwd, 'doctor')
  expect(doctor.stderr).toBe('')
  expect(doctor.stdout).not.toContain('Atlas cannot list or search')
  expect(doctor.code).toBe(0)
})

// A project installed a copy for Codex, and the user then took search access
// to the host skill folder away, or all access. Sync stops on the copy's
// path, so doctor fails the copy's line. It reads the copy's ownership file
// only after the copy's checks pass, so it finishes its other checks and
// shows no raw permission error.
const searchModes = [
  ['list but not search', 0o444],
  ['neither list nor search', 0o000],
] as const

for (const [access, mode] of searchModes) {
  test.skipIf(skipPermissions)(
    `doctor fails the line of a recorded copy in a host folder it may ${access}`,
    () => {
      const cwd = fixture()
      localSkill(cwd)
      expect(run(cwd, 'init').code).toBe(0)

      expect(
        run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
      ).toBe(0)

      const skills = join(cwd, '.agents/skills')
      chmodSync(skills, mode)

      try {
        const sync = run(cwd, 'sync', '--dry-run')
        const doctor = run(cwd, 'doctor')
        expect(sync.code).toBe(1)
        expect(doctor.code).toBe(1)
        expect(doctor.stderr).toBe('')
        expect(doctor.stdout).not.toContain(deniedError.text)
        expect(doctor.stdout).toContain('atlas.json')
        expect(doctor.stdout.split(unreadable)).toHaveLength(2)

        const message = sync.stderr
          .trim()
          .split('\n', 1)[0]!
          .replace(/^\S+\s+/, '')

        expect(message).toContain('Atlas cannot resolve skill path')

        expect(doctor.stdout).toMatch(
          /✗ \.agents\/skills\/review-check\/SKILL\.md/,
        )

        expect(doctor.stdout).toContain(message)
        expect(run(cwd, 'sync').code).toBe(1)
      } finally {
        chmodSync(skills, 0o755)
      }
    },
  )
}

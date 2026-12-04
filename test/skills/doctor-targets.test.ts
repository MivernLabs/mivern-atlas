import { join } from 'node:path'
import {
  mkdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { type Diagnostic } from '../../src/project/index.ts'
import { terminalSymbols } from '../../src/terminal/index.ts'
import {
  homesSupport,
  shownPath,
  skillsSupport,
  withoutAccess,
} from '../support/index.ts'

const { test } = homesSupport

const { fixture, homeFixture, instructions, localSkill, run, success } =
  skillsSupport

const modes = ['project', 'personal', 'skills-only'] as const

function setup(mode: (typeof modes)[number]) {
  const cwd = fixture()
  const root = mode === 'project' ? cwd : homeFixture()
  const flags = mode === 'project' ? [] : ['--scope', 'user', '--home', root]

  if (mode !== 'project') mkdirSync(join(root, '.claude'))
  if (mode !== 'skills-only') success(cwd, 'init', ...flags)

  localSkill(cwd)

  return { cwd, root, flags }
}

function syncMessage(stderr: string) {
  const prefix = `${terminalSymbols().fail} `

  return stderr
    .split('\n')
    .find((line) => line.startsWith(prefix))!
    .slice(prefix.length)
}

test.each(['formatting', 'extra field'])(
  'doctor fails an update when the old marker has changed %s',
  (edit) => {
    const { cwd } = setup('project')
    const add = ['skill', 'add', './review-check', '--host', 'codex']
    success(cwd, ...add)

    const folder = join(cwd, '.agents', 'skills', 'review-check')
    const saved = join(cwd, 'old-copy')
    const records = join(cwd, '.atlas', 'skill-installs.json')
    const oldRecords = readFileSync(records)
    renameSync(folder, saved)

    writeFileSync(
      join(cwd, 'review-check', 'SKILL.md'),
      instructions + '\nUpdated.\n',
    )

    success(cwd, ...add)

    renameSync(folder, join(cwd, 'new-copy'))
    renameSync(saved, folder)
    writeFileSync(records, oldRecords)

    const marker = join(folder, '.atlas-skill.json')
    const original = JSON.parse(readFileSync(marker, 'utf8'))

    const bytes =
      edit === 'formatting'
        ? JSON.stringify(original, null, 2) + '\n'
        : JSON.stringify({ ...original, extra: true }) + '\n'

    writeFileSync(marker, bytes)

    const sync = run(cwd, 'sync')
    const preview = run(cwd, 'sync', '--dry-run')
    expect(sync.code).toBe(1)
    expect(preview.code).toBe(1)
    const message = syncMessage(sync.stderr)

    expect(message).toContain(
      'differs from the file Atlas writes for this copy',
    )

    expect(preview.stderr).toContain('Atlas would keep the copy')

    const doctor = run(cwd, 'doctor', '--json')
    const rows = JSON.parse(doctor.stdout) as Diagnostic[]

    const markerRows = rows.filter(({ message }) =>
      String(message).includes(
        'differs from the file Atlas writes for this copy',
      ),
    )

    expect(markerRows).toEqual([
      {
        ok: false,
        level: 'fail',
        file: shownPath(
          join('.agents', 'skills', 'review-check', '.atlas-skill.json'),
        ),
        message,
      },
    ])

    expect(doctor.code).toBe(1)
    expect(readFileSync(marker, 'utf8')).toBe(bytes)
    expect(readFileSync(join(folder, 'SKILL.md'), 'utf8')).toBe(instructions)
  },
)

for (const [mode, host, hostDir] of [
  ...modes.map((mode) => [mode, 'claude', '.claude'] as const),
  ['personal', 'codex', '.agents'],
] as const) {
  // Windows does not consistently return ENAMETOOLONG for this link target.
  test.skipIf(process.platform === 'win32')(
    `sync and doctor name an overlong ${host} host link in ${mode} scope`,
    () => {
      const { cwd, root, flags } = setup(mode)

      if (host === 'codex') mkdirSync(join(root, '.codex'))

      success(cwd, 'skill', 'add', './review-check', '--host', host, ...flags)
      const base = join(root, hostDir, 'skills')
      renameSync(base, join(root, 'saved-skills'))
      symlinkSync('x'.repeat(256), base, 'dir')

      const requested = join(base, 'review-check')
      const message = `Atlas cannot resolve skill path ${shownPath(requested)} (ENAMETOOLONG). Check each link and folder along that path, then rerun.`

      const sync = run(cwd, 'sync', ...flags)
      const preview = run(cwd, 'sync', ...flags, '--dry-run')
      const doctor = run(cwd, 'doctor', ...flags)

      expect(sync.code).toBe(1)
      expect(preview.code).toBe(1)
      expect(doctor.code).toBe(1)
      expect(doctor.stderr).toBe('')

      for (const output of [sync.stderr, preview.stderr, doctor.stdout]) {
        expect(output).toContain(message)
        expect(output).not.toContain('ENAMETOOLONG: name too long')
        expect(output).not.toContain('Skill "review-check" did not sync.')
      }
    },
  )
}

// Root can search mode-000 directories, and Windows ignores POSIX mode bits.
const skipPermissions = process.getuid?.() === 0 || process.platform === 'win32'

for (const mode of modes) {
  test.skipIf(skipPermissions)(
    `doctor reports one stop for two skills in a locked host folder in ${mode} scope`,
    () => {
      const { cwd, root, flags } = setup(mode)
      mkdirSync(join(cwd, 'second-check'))

      writeFileSync(
        join(cwd, 'second-check', 'SKILL.md'),
        instructions.replace('name: review-check', 'name: second-check'),
      )

      for (const name of ['review-check', 'second-check'])
        success(cwd, 'skill', 'add', `./${name}`, '--host', 'claude', ...flags)

      const base = join(root, '.claude', 'skills')

      withoutAccess(base, () => {
        const sync = run(cwd, 'sync', ...flags)
        expect(sync.code).toBe(1)
        const message = syncMessage(sync.stderr)

        expect(message).toContain(
          mode === 'skills-only'
            ? 'Atlas cannot read'
            : 'Atlas cannot resolve skill path',
        )

        expect(sync.stderr).not.toContain('second-check')

        const doctor = run(cwd, 'doctor', ...flags, '--json')
        expect(doctor.code).toBe(1)
        expect(doctor.stderr).toBe('')
        const rows = JSON.parse(doctor.stdout) as Diagnostic[]

        const hostRows = rows.filter(({ file }) =>
          file.includes(shownPath(join('.claude', 'skills'))),
        )

        expect(
          hostRows.map(({ level, message }) => ({ level, message })),
        ).toEqual([
          { level: 'fail', message },
          {
            level: 'warn',
            message: expect.stringContaining(
              'Atlas cannot list or search this folder.',
            ),
          },
        ])
      })

      expect(run(cwd, 'doctor', ...flags).code).toBe(0)
    },
  )
}

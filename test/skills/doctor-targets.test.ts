import { join } from 'node:path'
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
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

function setup(mode: (typeof modes)[number], host = 'claude') {
  const cwd = fixture()
  const root = mode === 'project' ? cwd : homeFixture()
  const flags = mode === 'project' ? [] : ['--scope', 'user', '--home', root]

  if (mode !== 'project') mkdirSync(join(root, '.claude'))
  if (mode !== 'project' && host === 'codex') mkdirSync(join(root, '.codex'))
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

function readJson(path: string) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function writeJson(path: string, data: unknown) {
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n')
}

function addSecondSkill(cwd: string) {
  mkdirSync(join(cwd, 'second-check'))

  writeFileSync(
    join(cwd, 'second-check', 'SKILL.md'),
    instructions.replace('name: review-check', 'name: second-check'),
  )
}

function pendingUpdate(cwd: string, name: string) {
  const add = ['skill', 'add', `./${name}`, '--host', 'codex']
  success(cwd, ...add)

  const folder = join(cwd, '.agents', 'skills', name)
  const saved = join(cwd, `old-${name}`)
  const records = join(cwd, '.atlas', 'skill-installs.json')
  const oldRecords = readFileSync(records)
  renameSync(folder, saved)

  const source = join(cwd, name, 'SKILL.md')
  writeFileSync(source, readFileSync(source, 'utf8') + '\nUpdated.\n')
  success(cwd, ...add)
  renameSync(folder, join(cwd, `new-${name}`))
  renameSync(saved, folder)
  writeFileSync(records, oldRecords)

  const marker = join(folder, '.atlas-skill.json')
  const original = readJson(marker)
  writeJson(marker, original)

  return { marker, original, folder }
}

function doctorRows(cwd: string, flags: string[] = []) {
  const result = run(cwd, 'doctor', ...flags, '--json')
  expect(result.stderr).toBe('')

  return { code: result.code, rows: JSON.parse(result.stdout) as Diagnostic[] }
}

function markerRows(rows: Diagnostic[]) {
  return rows.filter(({ message }) =>
    String(message).includes(
      'differs from the file Atlas writes for this copy',
    ),
  )
}

function markerLabel(name: string) {
  return shownPath(join('.agents', 'skills', name, '.atlas-skill.json'))
}

test.each(['formatting', 'extra field'])(
  'doctor fails an update when the old marker has changed %s',
  (edit) => {
    const { cwd } = setup('project')
    const { marker, original, folder } = pendingUpdate(cwd, 'review-check')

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

    const { code, rows } = doctorRows(cwd)

    expect(markerRows(rows)).toEqual([
      { ok: false, level: 'fail', file: markerLabel('review-check'), message },
    ])

    expect(code).toBe(1)
    expect(readFileSync(marker, 'utf8')).toBe(bytes)
    expect(readFileSync(join(folder, 'SKILL.md'), 'utf8')).toBe(instructions)
  },
)

test('doctor fails an edited marker update for an uncached GitHub skill', () => {
  const { cwd } = setup('project')
  const { marker, original } = pendingUpdate(cwd, 'review-check')
  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)

  const githubSource = 'github:mivern/handbook:review-check'
  const lockPath = join(cwd, 'atlas.skills.lock.json')
  const lock = readJson(lockPath)
  lock.skills['review-check'].source = githubSource
  writeJson(lockPath, lock)
  writeJson(marker, { ...original, source: githubSource })
  rmSync(join(cwd, '.atlas', 'skill-cache'), { recursive: true })

  const { code, rows } = doctorRows(cwd)

  expect(
    rows.some(({ message }) =>
      String(message).includes('could not plan skill "review-check" offline'),
    ),
  ).toBe(true)

  expect(markerRows(rows)).toEqual([
    {
      ok: false,
      level: 'fail',
      file: markerLabel('review-check'),
      message: syncMessage(sync.stderr),
    },
  ])

  expect(code).toBe(1)
})

test('doctor defers the second edited marker update behind the first', () => {
  const { cwd } = setup('project')
  addSecondSkill(cwd)
  const first = pendingUpdate(cwd, 'review-check')
  pendingUpdate(cwd, 'second-check')

  const { code, rows } = doctorRows(cwd)
  expect(code).toBe(1)
  const firstSync = run(cwd, 'sync')
  expect(firstSync.code).toBe(1)
  writeFileSync(first.marker, JSON.stringify(first.original) + '\n')
  const secondSync = run(cwd, 'sync')
  expect(secondSync.code).toBe(1)

  const firstLabel = markerLabel('review-check')

  expect(markerRows(rows)).toEqual([
    {
      ok: false,
      level: 'fail',
      file: firstLabel,
      message: syncMessage(firstSync.stderr),
    },
    {
      ok: true,
      level: 'warn',
      file: markerLabel('second-check'),
      message: `atlas sync stops at ${firstLabel} first. After you fix it, atlas sync stops here. ${syncMessage(secondSync.stderr)}`,
    },
  ])
})

test.each(['journal', 'local edits'])(
  'doctor defers an edited marker update behind %s',
  (earlier) => {
    const { cwd } = setup('project')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    addSecondSkill(cwd)
    pendingUpdate(cwd, 'second-check')
    const sync = run(cwd, 'sync')
    expect(sync.code).toBe(1)

    const journal = join('.atlas', 'skill-transactions', 'broken.json')
    const skill = join('.agents', 'skills', 'review-check', 'SKILL.md')
    const stop = earlier === 'journal' ? journal : skill

    writeFileSync(
      join(cwd, stop),
      earlier === 'journal' ? '{' : instructions + '\nLocal edit.\n',
    )

    const { code, rows } = doctorRows(cwd)
    expect(code).toBe(1)

    expect(
      rows.filter(({ level }) => level === 'fail').map(({ file }) => file),
    ).toEqual([shownPath(stop)])

    expect(markerRows(rows)).toEqual([
      {
        ok: true,
        level: 'warn',
        file: markerLabel('second-check'),
        message: `atlas sync stops at ${shownPath(stop)} first. After you fix it, atlas sync stops here. ${syncMessage(sync.stderr)}`,
      },
    ])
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
      const { cwd, root, flags } = setup(mode, host)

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
      const { rows } = doctorRows(cwd, flags)

      expect(
        rows
          .filter(({ level }) => level === 'fail')
          .map(({ message }) => message),
      ).toEqual([message])

      for (const output of [sync.stderr, preview.stderr, doctor.stdout]) {
        expect(output).toContain(message)
        expect(output).not.toContain('ENAMETOOLONG: name too long')
        expect(output).not.toContain('Skill "review-check" did not sync.')
      }
    },
  )
}

// Root can search mode-000 directories. withoutAccess uses icacls on Windows.
const skipPermissions = process.getuid?.() === 0

for (const mode of modes) {
  test.skipIf(skipPermissions)(
    `doctor reports one stop for two skills in a locked host folder in ${mode} scope`,
    () => {
      const { cwd, root, flags } = setup(mode)
      addSecondSkill(cwd)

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

test.skipIf(skipPermissions)(
  'doctor reports one stop for skipped copies in a locked host folder',
  () => {
    const { cwd, root, flags } = setup('skills-only')
    addSecondSkill(cwd)

    for (const name of ['review-check', 'second-check'])
      success(cwd, 'skill', 'add', `./${name}`, '--host', 'claude', ...flags)

    const manifest = join(root, '.atlas', 'atlas.skills.json')
    const selections = readJson(manifest)
    for (const name of ['review-check', 'second-check'])
      selections.skills[name].hosts = ['codex']
    writeJson(manifest, selections)

    withoutAccess(join(root, '.claude', 'skills'), () => {
      const sync = run(cwd, 'sync', ...flags)
      expect(sync.code).toBe(1)
      const message = syncMessage(sync.stderr)
      expect(message).toContain('review-check')
      expect(sync.stderr).not.toContain('second-check')

      const { code, rows } = doctorRows(cwd, flags)
      expect(code).toBe(1)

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
  },
)

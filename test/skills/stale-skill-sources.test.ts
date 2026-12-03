import { join } from 'node:path'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  folderDeleteCommand,
  homesSupport,
  shownPath,
  skillsSupport,
} from '../support/index.ts'
import {
  unpinnedCatalog,
  sourceAdvice,
  editState,
} from '../support/unpinned-catalog.ts'

const { test } = homesSupport

const {
  fixture,
  localSkill,
  run,
  selectProjectHosts,
  instructions,
  expectNoOutput,
  success,
  successWithWarnings,
} = skillsSupport

test('doctor and skill remove protect a local folder when its pin is stale', () => {
  const cwd = fixture()
  const parent = localSkill(cwd)
  mkdirSync(join(parent, 'nested'))

  writeFileSync(
    join(parent, 'nested/SKILL.md'),
    instructions.replace('review-check', 'nested-check'),
  )

  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  const copy = join(cwd, '.agents/skills/review-check')

  success(
    cwd,
    'skill',
    'add',
    './.agents/skills/review-check/nested',
    '--host',
    'codex',
  )

  editState(cwd, 'atlas.skills.json', (state) => {
    state.skills['nested-check']!.request += '/.'
  })

  selectProjectHosts(cwd, ['claude'])

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    sourceAdvice.replace('notes-check', 'nested-check'),
  )

  expectNoOutput(doctor, 'To delete')

  const removed = successWithWarnings(cwd, 'skill', 'remove', 'review-check')

  expect(removed.stderr).toContain(
    sourceAdvice.replace('notes-check', 'nested-check'),
  )

  expectNoOutput(removed, 'To delete')
  expect(existsSync(join(copy, 'nested/SKILL.md'))).toBe(true)
})

test.each(['same', 'different'])(
  'doctor and skill remove protect the selected catalog when the stale pin names a %s source',
  (kind) => {
    const { cwd, copy } = unpinnedCatalog()
    const catalog = join(copy, 'catalog')
    const base = join(catalog, 'notes')
    const oldVersion = readFileSync(join(base, '1.0.0.json'), 'utf8')

    writeFileSync(
      join(base, '1.0.1.json'),
      oldVersion.replace('1.0.0', '1.0.1'),
    )

    if (kind === 'different') {
      const old = join(cwd, 'old-review')
      mkdirSync(old)

      writeFileSync(
        join(old, 'SKILL.md'),
        instructions.replace('review-check', 'old-review'),
      )

      cpSync(catalog, join(old, 'catalog'), { recursive: true })
      success(cwd, 'skill', 'add', './old-review', '--host', 'codex')

      editState(cwd, 'atlas.json', (state) => {
        state.sources.old = './.agents/skills/old-review/catalog'
      })
    }

    editState(cwd, 'atlas.skills.json', (state) => {
      delete state.skills['notes-check']
    })

    success(
      cwd,
      'skill',
      'add',
      `${kind === 'same' ? 'team' : 'old'}/notes@1.0.0`,
      '--host',
      kind === 'same' ? 'codex' : 'claude',
    )

    editState(cwd, 'atlas.skills.json', (state) => {
      state.skills['notes-check']!.request = 'team/notes@1.0.1'
    })

    const advice =
      kind === 'same'
        ? sourceAdvice
        : 'This folder may hold the source of the selected skill "notes-check". Leave it in place. Rerun atlas skill add with its pinned source and hosts. Then run atlas skill remove notes-check and atlas skill add with the selected source and hosts, then run atlas sync. Run sync only after the final add.'

    const doctor = run(cwd, 'doctor')
    expect(doctor.code).toBe(1)
    expect(doctor.stdout).toContain(advice)

    expect(doctor.stdout).toContain(
      `Atlas found a skill copy at "${shownPath(copy)}"`,
    )

    expectNoOutput(doctor, folderDeleteCommand(copy))

    const removed = successWithWarnings(cwd, 'skill', 'remove', 'review-check')
    expect(removed.stderr).toContain(advice)
    expectNoOutput(removed, 'To delete')
    expect(existsSync(join(base, '1.0.1.json'))).toBe(true)

    if (kind === 'different') {
      const older = successWithWarnings(cwd, 'skill', 'remove', 'old-review')
      expect(older.stderr).toContain(advice)
      expectNoOutput(older, 'To delete')

      expect(
        existsSync(
          join(cwd, '.agents/skills/old-review/catalog/notes/1.0.0.json'),
        ),
      ).toBe(true)

      successWithWarnings(
        cwd,
        'skill',
        'add',
        'old/notes@1.0.0',
        '--host',
        'claude',
      )

      successWithWarnings(cwd, 'skill', 'remove', 'notes-check')

      successWithWarnings(
        cwd,
        'skill',
        'add',
        'team/notes@1.0.1',
        '--host',
        'claude',
      )

      expect(run(cwd, 'sync').code).toBe(0)
      expect(existsSync(join(base, '1.0.1.json'))).toBe(true)
    }
  },
)

test('the printed steps change a stale local pin to the selected source', () => {
  const cwd = fixture()
  const nested = join(localSkill(cwd), 'nested')
  const old = join(cwd, 'old-notes')
  const skill = instructions.replace('review-check', 'notes-check')
  mkdirSync(nested)
  mkdirSync(old)
  writeFileSync(join(nested, 'SKILL.md'), skill)
  writeFileSync(join(old, 'SKILL.md'), skill)

  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  success(cwd, 'skill', 'add', './old-notes', '--host', 'codex')
  const selected = './.agents/skills/review-check/nested'

  editState(cwd, 'atlas.skills.json', (state) => {
    state.skills['notes-check']!.request = selected
  })

  selectProjectHosts(cwd, ['claude'])

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toContain(
    'Rerun atlas skill add with its pinned source and hosts. Then run atlas skill remove notes-check and atlas skill add with the selected source and hosts, then run atlas sync. Run sync only after the final add.',
  )

  successWithWarnings(cwd, 'skill', 'add', './old-notes', '--host', 'codex')
  successWithWarnings(cwd, 'skill', 'remove', 'notes-check')
  successWithWarnings(cwd, 'skill', 'add', selected, '--host', 'codex')
  expect(run(cwd, 'sync').code).toBe(0)
  expect(existsSync(join(cwd, selected, 'SKILL.md'))).toBe(true)
})

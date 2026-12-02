import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  diagnosticRow,
  folderDeleteCommand,
  homesSupport,
  linkDeleteCommand,
  shellArgument,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

// Doctor says what sync's retirement does with a copy in a folder the skill
// is no longer selected for, because it makes the same checks, including
// that the copy's files match the pin.
const { test } = homesSupport

const {
  fixture,
  homeFixture,
  localSkill,
  run,
  selectProjectHosts,
  instructions,
} = skillsSupport

const { expectNoOutput, success, successWithWarnings } = skillsSupport

test.each([
  [
    'after a host change',
    (cwd: string) => {
      success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
      selectProjectHosts(cwd, ['claude'])

      return join(cwd, '.agents/skills/review-check')
    },
  ],
  [
    'after skill remove --host claude while OpenCode keeps the skill',
    (cwd: string) => {
      success(
        cwd,
        'skill',
        'add',
        './review-check',
        '--host',
        'claude',
        '--host',
        'opencode',
      )

      successWithWarnings(
        cwd,
        'skill',
        'remove',
        'review-check',
        '--host',
        'claude',
      )

      return join(cwd, '.claude/skills/review-check')
    },
  ],
])('doctor says that sync keeps an edited copy it retires %s', (_, setup) => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  const copy = setup(cwd)
  writeFileSync(join(copy, 'notes.md'), 'My work.\n')

  const relative = copy.slice(cwd.length + 1)
  const doctor = success(cwd, 'doctor')

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      `${shownPath(relative)}/.atlas-skill.json`,
      `Skill copy "review-check" is in a folder the skill is no longer selected for. This machine's install record shows that Atlas created it, but atlas sync keeps it because it has local edits. Back it up before you delete it.\nTo delete it, run:\n  ${folderDeleteCommand(copy)}`,
    ),
  )

  expectNoOutput(doctor, 'moves or removes it')

  expect(successWithWarnings(cwd, 'sync').stderr).toContain(
    `Left obsolete skill copy at ${shownPath(copy)} because it has local edits or its ownership could not be verified.\nTo delete it, run:\n  ${folderDeleteCommand(copy)}`,
  )

  expect(existsSync(join(copy, 'notes.md'))).toBe(true)
})

// A link the user put in place of a copy that sync retires leads to a folder
// Atlas never checked. Sync drops the record and gives the command that
// deletes only the link, and doctor says so instead of asking for a rerun.
test('doctor says what sync does with a retired copy replaced with a link', () => {
  const cwd = fixture()
  localSkill(cwd)
  const mine = join(cwd, 'mine')
  mkdirSync(mine)
  writeFileSync(join(mine, 'SKILL.md'), `${instructions}Mine.\n`)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'claude')
  const copy = join(cwd, '.claude/skills/review-check')
  rmSync(copy, { recursive: true })
  symlinkSync(mine, copy, 'dir')
  selectProjectHosts(cwd, ['codex'])

  const doctor = run(cwd, 'doctor')
  expect(doctor.stdout).not.toContain('Rerun')

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      `.claude/skills/review-check/SKILL.md`,
      `The skill is no longer selected for the recorded copy at ${shownPath(copy)}. atlas sync drops this record and leaves what is at that path because its recorded route changed. atlas sync changes no skill while a selected skill fails to load or to plan its install.\nTo delete the link, run:\n  ${linkDeleteCommand(copy)}`,
    ),
  )

  expect(successWithWarnings(cwd, 'sync').stderr).toContain(
    `Left recorded skill copy at ${shownPath(copy)} because its recorded route changed.\nTo delete the link, run:\n  ${linkDeleteCommand(copy)}`,
  )

  expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toContain('Mine.')
  expect(run(cwd, 'doctor').stdout).not.toContain(shownPath(copy))
})

// A selected pack skill without a pin may read from anywhere in its pack
// folder, and sync learns its source folder only once it loads the skill.
// So doctor does not promise what sync does with a copy that holds that
// folder.
test('doctor leaves the decision to sync for a copy that holds the pack folder of a skill without a pin', () => {
  const cwd = fixture()
  const catalog = join(localSkill(cwd), 'catalog')
  mkdirSync(join(catalog, 'notes/skills/notes-check'), { recursive: true })

  writeFileSync(
    join(catalog, 'notes/1.0.0.json'),
    '{"schema":1,"name":"notes","version":"1.0.0","resources":[{"kind":"skill","path":"skills/notes-check"}]}',
  )

  writeFileSync(
    join(catalog, 'notes/skills/notes-check/SKILL.md'),
    instructions.replace('name: review-check', 'name: notes-check'),
  )

  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  const lock = join(cwd, 'atlas.skills.lock.json')
  const older = readFileSync(lock)
  const copy = join(cwd, '.agents/skills/review-check')
  const manifest = JSON.parse(readFileSync(join(cwd, 'atlas.json'), 'utf8'))

  writeFileSync(
    join(cwd, 'atlas.json'),
    JSON.stringify({
      ...manifest,
      sources: { team: './.agents/skills/review-check/catalog' },
    }),
  )

  success(cwd, 'skill', 'add', 'team/notes@1.0.0', '--host', 'codex')
  writeFileSync(lock, older)
  selectProjectHosts(cwd, ['claude'])

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)
  expect(doctor.stderr).toBe('')

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      `.agents/skills/review-check/.atlas-skill.json`,
      `Skill copy "review-check" is in a folder the skill is no longer selected for. This machine's install record shows that Atlas created it. This copy may hold the source folder of another selected skill that the lock does not pin. atlas sync decides what to do with the copy once it loads that skill.\nTo delete it, run:\n  ${folderDeleteCommand(copy)}`,
    ),
  )

  expectNoOutput(doctor, 'atlas sync keeps it')

  // Sync cannot load that skill without its pin, so it changes no skill.
  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain('Missing or stale lock for skill "notes-check"')
  expect(existsSync(join(copy, 'catalog/notes/1.0.0.json'))).toBe(true)
})

// A copy that still matches its pin goes on the next sync, as doctor says.
test('doctor says that sync removes an unchanged copy it retires', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  selectProjectHosts(cwd, ['claude'])
  const copy = join(cwd, '.agents/skills/review-check')

  expect(success(cwd, 'doctor').stdout).toMatch(
    diagnosticRow(
      'warn',
      `.agents/skills/review-check/.atlas-skill.json`,
      `Skill copy "review-check" is in a folder the skill is no longer selected for. This machine's install record shows that Atlas created it. atlas sync moves or removes it. atlas sync changes no skill while a selected skill fails to load or to plan its install.\n`,
    ),
  )

  expect(success(cwd, 'sync').stdout).toContain(
    `Removed obsolete skill copy at ${shownPath(copy)}.`,
  )

  expect(existsSync(copy)).toBe(false)
})

// A host folder linked to another host's folder leads the new host to the
// same copy. Sync keeps using it, so doctor reports nothing to delete.
test('doctor reports no leftover for a copy that a linked host folder leads to', () => {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  localSkill(cwd)
  success(cwd, 'init', ...scope)
  const manifest = join(home, '.atlas/atlas.json')

  writeFileSync(
    manifest,
    JSON.stringify({
      ...JSON.parse(readFileSync(manifest, 'utf8')),
      hosts: ['codex', 'claude'],
    }),
  )

  success(cwd, 'sync', ...scope)

  success(cwd, 'skill', 'add', './review-check', '--host', 'codex', ...scope)
  mkdirSync(join(home, '.claude'), { recursive: true })
  symlinkSync('../.agents/skills', join(home, '.claude/skills'), 'dir')
  const selections = join(home, '.atlas/atlas.skills.json')
  const state = JSON.parse(readFileSync(selections, 'utf8'))
  state.skills['review-check'].hosts = ['claude']
  writeFileSync(selections, JSON.stringify(state))

  const doctor = success(cwd, 'doctor', ...scope)
  expectNoOutput(doctor, 'review-check/.atlas-skill.json')
  expectNoOutput(doctor, 'rm -r')

  success(cwd, 'sync', ...scope)

  expect(existsSync(join(home, '.agents/skills/review-check/SKILL.md'))).toBe(
    true,
  )
})

// Sync stops before it retires anything when it cannot install the skill
// at its new folder, so doctor does not say that sync moves the copy.
test('doctor does not promise a retirement that an unmanaged folder blocks', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  selectProjectHosts(cwd, ['claude'])
  const blocking = join(cwd, '.claude/skills/review-check')
  mkdirSync(blocking, { recursive: true })
  writeFileSync(join(blocking, 'SKILL.md'), `${instructions}Authored.\n`)

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)
  expect(doctor.stderr).toBe('')
  expectNoOutput(doctor, 'atlas sync moves or removes it.')

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'fail',
      `.claude/skills/review-check`,
      `Skill "review-check" did not sync. An unmanaged skill exists at "${shownPath(blocking)}". Move it aside before installing with Atlas.\n`,
    ),
  )

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      `.agents/skills/review-check/.atlas-skill.json`,
      `Skill copy "review-check" is in a folder the skill is no longer selected for. This machine's install record shows that Atlas created it. atlas sync stops before it moves or removes it. Skill "review-check" did not sync. An unmanaged skill exists at "${shownPath(blocking)}". Move it aside before installing with Atlas. Then run atlas sync. atlas sync changes no skill while a selected skill fails to load or to plan its install.\n`,
    ),
  )

  expectNoOutput(doctor, 'rm -r')
  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)
  expect(sync.stderr).toContain('An unmanaged skill exists at')
  expect(existsSync(join(cwd, '.agents/skills/review-check'))).toBe(true)
})

test('doctor repeats scope and home when blocked from retiring a personal copy', () => {
  const cwd = fixture()
  const home = homeFixture()
  const scope = ['--scope', 'user', '--home', home]
  localSkill(cwd)
  success(cwd, 'init', ...scope)
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex', ...scope)

  const file = join(home, '.atlas/atlas.skills.json')
  const selections = JSON.parse(readFileSync(file, 'utf8'))
  selections.skills['review-check'].hosts = ['claude']
  writeFileSync(file, JSON.stringify(selections))

  const blocking = join(home, '.claude/skills/review-check')
  mkdirSync(blocking, { recursive: true })

  writeFileSync(
    join(blocking, 'SKILL.md'),
    `${instructions}Authored.
`,
  )

  const doctor = run(cwd, 'doctor', ...scope)
  expect(doctor.code).toBe(1)

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      '~/.agents/skills/review-check/.atlas-skill.json',
      `Skill copy "review-check" is in a folder the skill is no longer selected for. This machine's install record shows that Atlas created it. atlas sync stops before it moves or removes it. Skill "review-check" did not sync. An unmanaged skill exists at "${shownPath(blocking)}". Move it aside before installing with Atlas. Then run atlas sync --scope user --home ${shellArgument(home)}. atlas sync changes no skill while a selected skill fails to load or to plan its install.
`,
    ),
  )
})

// When sync cannot read the skill's lock, doctor reports that failure on its
// own line. The install record still shows that Atlas created the copy, so
// doctor gives no delete command and says that sync handles the copy.
test('doctor gives no delete command for a recorded copy when the lock fails', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
  selectProjectHosts(cwd, ['claude'])
  const lock = join(cwd, 'atlas.skills.lock.json')
  const state = JSON.parse(readFileSync(lock, 'utf8'))
  const digest: string = state.skills['review-check'].selection
  const last = digest.endsWith('0') ? '1' : '0'
  state.skills['review-check'].selection = `${digest.slice(0, -1)}${last}`
  writeFileSync(lock, JSON.stringify(state))

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(1)
  expect(doctor.stderr).toBe('')

  expect(doctor.stdout).toMatch(
    diagnosticRow(
      'warn',
      `.agents/skills/review-check/.atlas-skill.json`,
      `Skill copy "review-check" is in a folder the skill is no longer selected for. This machine's install record shows that Atlas created it. atlas sync handles it once the failure above is fixed.`,
    ),
  )

  expectNoOutput(doctor, 'rm -r')
})

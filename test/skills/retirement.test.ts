import { join } from 'node:path'
import {
  writeFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  existsSync,
  cpSync,
  symlinkSync,
  readdirSync,
  renameSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { renderLines } from '../../src/output/index.ts'
import { installSkillLines } from '../../src/skills/index.ts'
import {
  folderDeleteCommand,
  homesSupport,
  linkDeleteCommand,
  shownPath,
  skillsSupport,
} from '../support/index.ts'

const { test, homeTest } = homesSupport

const {
  fixture,
  localSkill,
  run,
  instructions,
  homeFixture,
  selectProjectHosts,
} = skillsSupport

test.each([false, true])(
  'covering-set changes preserve edited copies when local edits are %p',
  (edited) => {
    const cwd = fixture()
    localSkill(cwd)
    const command = ['skill', 'add', './review-check', '--host', 'opencode']
    expect(run(cwd, ...command).code).toBe(0)
    const old = join(cwd, '.agents/skills/review-check/SKILL.md')
    const next = join(cwd, '.claude/skills/review-check/SKILL.md')
    const oldContent = edited ? '# Local work\n' : instructions
    writeFileSync(old, oldContent)
    mkdirSync(join(next, '..'), { recursive: true })
    writeFileSync(next, '# Unmanaged\n')
    expect(run(cwd, ...command, '--host', 'claude').code).toBe(1)
    expect(readFileSync(old, 'utf8')).toBe(oldContent)
    expect(readFileSync(next, 'utf8')).toBe('# Unmanaged\n')
    rmSync(join(next, '..'), { recursive: true })
    const result = run(cwd, ...command, '--host', 'claude')
    expect(result.code).toBe(0)
    expect(readFileSync(next, 'utf8')).toBe(instructions)

    if (edited) {
      expect(readFileSync(old, 'utf8')).toBe('# Local work\n')
      expect(result.stderr).toContain('because it has local edits')
    } else {
      expect(existsSync(old)).toBe(false)
      expect(result.stdout).toContain('Removed obsolete skill copy')
    }
  },
)

test('sync previews and removes only the recorded obsolete covering-set copy', () => {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'claude').code,
  ).toBe(0)

  const obsolete = join(cwd, '.claude/skills/review-check')
  const userCopy = join(cwd, '.kiro/skills/review-check')
  cpSync(obsolete, userCopy, { recursive: true })

  writeFileSync(
    join(cwd, 'atlas.skills.json'),
    '{"schema":1,"skills":{"review-check":{"request":"./review-check","hosts":["codex"]}}}',
  )

  const preview = run(cwd, 'sync', '--dry-run')
  expect(preview.code).toBe(0)

  expect(preview.stdout).toContain(
    `Would remove obsolete skill copy at ${shownPath(obsolete)}.`,
  )

  expect(preview.stdout).toContain(
    `install: ${shownPath(join(cwd, '.agents/skills/review-check'))}`,
  )

  expect(preview.stdout).not.toContain(shownPath(userCopy))
  expect(existsSync(obsolete)).toBe(true)

  expect(run(cwd, 'sync').stdout).toContain(
    `Removed obsolete skill copy at ${shownPath(obsolete)}`,
  )

  expect(existsSync(obsolete)).toBe(false)
  expect(readFileSync(join(userCopy, 'SKILL.md'), 'utf8')).toBe(instructions)

  expect(
    readFileSync(join(cwd, '.agents/skills/review-check/SKILL.md'), 'utf8'),
  ).toBe(instructions)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'codex').code,
  ).toBe(0)

  expect(readFileSync(join(userCopy, 'SKILL.md'), 'utf8')).toBe(instructions)
})

test('keeps and reports a recorded obsolete copy with an added empty directory', () => {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)
  const add = ['skill', 'add', './review-check', '--host', 'opencode']
  expect(run(cwd, ...add).code).toBe(0)
  const added = join(cwd, '.agents/skills/review-check/my-work/empty')
  mkdirSync(added, { recursive: true })
  const preview = run(cwd, ...add, '--host', 'claude', '--dry-run')
  expect(preview.stdout).not.toContain('Would remove obsolete')
  const result = run(cwd, ...add, '--host', 'claude')
  expect(result.code).toBe(0)
  expect(result.stderr).toContain('Left obsolete skill copy')
  expect(existsSync(added)).toBe(true)

  expect(
    readFileSync(join(cwd, '.claude/skills/review-check/SKILL.md'), 'utf8'),
  ).toBe(instructions)
})

test('the first sync of a legacy skill lock records current paths without cleaning other copies', () => {
  const cwd = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'opencode').code,
  ).toBe(0)

  const file = join(cwd, 'atlas.skills.lock.json')
  const lock = JSON.parse(readFileSync(file, 'utf8'))
  delete lock.skills['review-check'].paths
  rmSync(join(cwd, '.atlas/skill-installs.json'))
  writeFileSync(file, JSON.stringify(lock))

  writeFileSync(
    join(cwd, 'atlas.skills.json'),
    '{"schema":1,"skills":{"review-check":{"request":"./review-check","hosts":["claude"]}}}',
  )

  expect(run(cwd, 'sync').code).toBe(0)

  expect(
    JSON.parse(readFileSync(file, 'utf8')).skills['review-check'].paths,
  ).toEqual([
    expect.objectContaining({
      requested: '.claude/skills/review-check',
      destination: '.claude/skills/review-check',
    }),
  ])

  expect(run(cwd, 'sync').code).toBe(0)

  expect(
    readFileSync(join(cwd, '.agents/skills/review-check/SKILL.md'), 'utf8'),
  ).toBe(instructions)
})

homeTest(
  'rechecks the recorded obsolete route before cleanup and keeps the new publication recoverable',
  async () => {
    const cwd = fixture()
    const home = homeFixture()
    localSkill(cwd)
    const former = join(home, 'former')
    const next = join(home, 'next')
    const linked = join(home, '.agents/skills')
    for (const dir of [former, next, join(home, '.agents')]) mkdirSync(dir)
    symlinkSync(former, linked)

    const old = {
      scope: 'user' as const,
      flags: ` --scope user --home ${home}`,
      hosts: ['opencode' as const],
      home,
    }

    const widened = { ...old, hosts: ['claude' as const] }
    await installSkillLines(cwd, './review-check', old)

    await expect(
      installSkillLines(cwd, './review-check', widened, () => {
        rmSync(linked)
        symlinkSync(next, linked)
      }),
    ).rejects.toThrow('changed during reconciliation')

    const obsolete = join(former, 'review-check/SKILL.md')
    const installed = join(home, '.claude/skills/review-check/SKILL.md')
    expect(readFileSync(obsolete, 'utf8')).toBe(instructions)
    expect(readFileSync(installed, 'utf8')).toBe(instructions)

    rmSync(linked)
    symlinkSync(former, linked)

    expect(
      renderLines(await installSkillLines(cwd, './review-check', widened)),
    ).toContain('Recovered recorded skill publication')

    expect(existsSync(obsolete)).toBe(false)

    const state = JSON.parse(
      readFileSync(join(home, '.atlas/skill-installs.json'), 'utf8'),
    )

    expect(state.skills['review-check']).toEqual([
      expect.objectContaining({
        requested: '.claude/skills/review-check',
        destination: '.claude/skills/review-check',
      }),
    ])

    expect(readdirSync(join(home, '.atlas/skill-transactions'))).toEqual([])
  },
)

test('sync reports and drops a linked obsolete route while preserving its target', () => {
  const cwd = fixture()
  const other = fixture()
  localSkill(cwd)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'claude').code,
  ).toBe(0)

  const linked = join(cwd, '.claude/skills/review-check')
  const authored = localSkill(other)
  rmSync(linked, { recursive: true })
  symlinkSync(authored, linked)
  selectProjectHosts(cwd, ['codex'])
  const result = run(cwd, 'sync')
  expect(result.code).toBe(0)
  expect(result.stderr).toContain('because its recorded route changed')
  expect(readFileSync(join(linked, 'SKILL.md'), 'utf8')).toBe(instructions)
  expect(run(cwd, 'sync').stderr).not.toContain('its recorded route changed')
})

test.each(['an edit', 'a replacement folder'])(
  'retirement gives delete advice when the planned folder has %s before removal',
  async (change) => {
    const cwd = fixture()
    localSkill(cwd)
    const copy = join(cwd, '.agents/skills/review-check')
    const note = join(copy, 'notes.md')

    await installSkillLines(cwd, './review-check', {
      scope: 'project',
      flags: undefined,
      hosts: ['opencode'],
    })

    const lines = await installSkillLines(
      cwd,
      './review-check',
      {
        scope: 'project',
        flags: undefined,
        hosts: ['claude'],
      },
      () => {
        if (change === 'a replacement folder') {
          renameSync(copy, join(cwd, 'copy-aside'))
          mkdirSync(copy)
        }

        writeFileSync(note, 'Mine.\n')
      },
    )

    expect(renderLines(lines)).toContain(folderDeleteCommand(copy))
    expect(readFileSync(note, 'utf8')).toBe('Mine.\n')
  },
)

test('sync and its dry run give a command that deletes only a replacement link', () => {
  const cwd = fixture()
  localSkill(cwd)
  const mine = join(cwd, 'mine')
  mkdirSync(mine)
  writeFileSync(join(mine, 'SKILL.md'), `${instructions}Mine.\n`)
  expect(run(cwd, 'init').code).toBe(0)

  expect(
    run(cwd, 'skill', 'add', './review-check', '--host', 'claude').code,
  ).toBe(0)

  const copy = join(cwd, '.claude/skills/review-check')
  rmSync(copy, { recursive: true })
  symlinkSync(mine, copy, 'dir')
  selectProjectHosts(cwd, ['codex'])

  for (const args of [['sync', '--dry-run'], ['sync']]) {
    const result = run(cwd, ...args)
    expect(result.code).toBe(0)

    expect(result.stderr).toContain(
      `To delete the link, run:\n  ${linkDeleteCommand(copy)}`,
    )
  }

  expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toContain('Mine.')
})

test('sync, its dry run and doctor give delete advice for a replacement folder', () => {
  const { cwd, root, copy } = skillsSupport.installedCopy('project')
  renameSync(copy, join(root, 'copy-aside'))
  cpSync(join(root, 'copy-aside'), copy, { recursive: true })
  selectProjectHosts(cwd, ['codex'])

  const doctor = skillsSupport.success(cwd, 'doctor')
  const preview = skillsSupport.successWithWarnings(cwd, 'sync', '--dry-run')
  const sync = skillsSupport.successWithWarnings(cwd, 'sync')

  for (const result of [doctor, preview, sync]) {
    expect(result.stdout + result.stderr).toContain(
      'it is not the folder this machine recorded.',
    )

    expect(result.stdout + result.stderr).toContain(folderDeleteCommand(copy))
  }

  expect(readFileSync(join(copy, 'SKILL.md'), 'utf8')).toBe(instructions)
})

const caseProbe = fixture()
writeFileSync(join(caseProbe, 'probe'), '')
const ignoresCase = existsSync(join(caseProbe, 'PROBE'))

test.skipIf(!ignoresCase)(
  'retirement names a case-renamed replacement by its on-disk path',
  () => {
    const { cwd, root, copy } = skillsSupport.installedCopy('project')
    const saved = join(root, 'copy-aside')
    const renamed = join(copy, '..', 'Review-Check')
    renameSync(copy, saved)
    cpSync(saved, renamed, { recursive: true })
    selectProjectHosts(cwd, ['codex'])

    const doctor = skillsSupport.success(cwd, 'doctor')
    expect(doctor.stdout).toContain('Review-Check/')
    expect(doctor.stdout).toContain(folderDeleteCommand(renamed))

    for (const args of [['sync', '--dry-run'], ['sync']]) {
      const result = skillsSupport.successWithWarnings(cwd, ...args)

      expect(result.stderr).toContain(
        `Left recorded skill copy at ${shownPath(renamed)} because it is not the folder this machine recorded. Back it up before you delete it.\nTo delete it, run:\n  ${folderDeleteCommand(renamed)}`,
      )
    }

    expect(readFileSync(join(renamed, 'SKILL.md'), 'utf8')).toBe(instructions)
  },
)

test.skipIf(!ignoresCase)(
  'retirement names an edited marker in a case-renamed copy by its on-disk path',
  () => {
    const { cwd, copy } = skillsSupport.installedCopy('project')
    const renamed = join(copy, '..', 'Review-Check')
    renameSync(copy, renamed)
    const marker = '.atlas-skill.json'
    const file = join(renamed, marker)
    const contents = readFileSync(file, 'utf8') + '\n'
    writeFileSync(file, contents)
    selectProjectHosts(cwd, ['codex'])

    const doctor = skillsSupport.success(cwd, 'doctor')
    const preview = skillsSupport.successWithWarnings(cwd, 'sync', '--dry-run')
    const sync = skillsSupport.successWithWarnings(cwd, 'sync')

    for (const result of [doctor, preview, sync]) {
      const output = result.stdout + result.stderr

      expect(output).toContain(
        `The ${marker} file of the skill copy at ${shownPath(renamed)} differs`,
      )

      expect(output).toContain(folderDeleteCommand(renamed))
    }

    expect(readFileSync(file, 'utf8')).toBe(contents)
  },
)

test.skipIf(!ignoresCase)(
  'skill remove names an edited marker in a case-renamed copy by its on-disk path',
  () => {
    const { cwd, copy } = skillsSupport.installedCopy('project')
    const renamed = join(copy, '..', 'Review-Check')
    renameSync(copy, renamed)
    const marker = '.atlas-skill.json'
    const file = join(renamed, marker)
    const contents = readFileSync(file, 'utf8') + '\n'
    writeFileSync(file, contents)

    const removed = skillsSupport.successWithWarnings(
      cwd,
      'skill',
      'remove',
      'review-check',
    )

    expect(removed.stderr).toContain(
      `The ${marker} file of the skill copy at ${shownPath(renamed)} differs`,
    )

    expect(removed.stderr).toContain(folderDeleteCommand(renamed))
    expect(readFileSync(file, 'utf8')).toBe(contents)
  },
)

test.each(['case rename', 'missing lock entry'])(
  'doctor identifies a replacement folder after a %s',
  (kind) => {
    const { cwd, root, copy, records } = skillsSupport.installedCopy('project')
    const saved = join(root, 'copy-aside')
    renameSync(copy, saved)

    const replacement =
      kind === 'case rename' ? join(copy, '..', 'Review-Check') : copy

    cpSync(saved, replacement, { recursive: true })

    if (kind === 'case rename' && !existsSync(copy)) return

    selectProjectHosts(cwd, ['codex'])

    if (kind === 'missing lock entry') {
      writeFileSync(records[1]!, '{"schema":1,"skills":{}}')
    }

    const doctor = run(cwd, 'doctor')

    expect(doctor.stdout).not.toContain(
      'install record shows that Atlas created it',
    )

    if (kind === 'missing lock entry') {
      expect(doctor.code).toBe(1)
      expect(doctor.stdout).toContain('The folder differs from this machine')
      skillsSupport.expectNoOutput(doctor, 'To delete')
    } else {
      expect(doctor.code).toBe(0)

      expect(doctor.stdout).toContain(
        'it is not the folder this machine recorded',
      )

      expect(doctor.stdout).toContain('To delete it, run')
    }
  },
)

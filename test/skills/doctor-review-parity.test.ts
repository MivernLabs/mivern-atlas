import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import {
  diagnosticRow,
  homesSupport,
  shownPath,
  skillsSupport,
  withoutAccess,
  withoutAttributes,
} from '../support/index.ts'

const { test } = homesSupport

const {
  fixture,
  interrupt,
  interruptRemoval,
  localSkill,
  run,
  selectProjectHosts,
  success,
} = skillsSupport

const skipAccess = process.getuid?.() === 0
const skipModeBits = process.getuid?.() === 0 || process.platform === 'win32'
const skipAttributes = process.platform !== 'darwin' || process.getuid?.() === 0

function caseInsensitiveDisk() {
  const folder = fixture()
  writeFileSync(join(folder, 'probe'), '')

  return existsSync(join(folder, 'PROBE'))
}

const ignoresCase = caseInsensitiveDisk()

function syncMessage(result: { stderr: string }): string {
  return result.stderr
    .trim()
    .split('\n', 1)[0]!
    .replace(/^\S+\s+/, '')
}

function addExtraCopy(cwd: string) {
  const extra = join(cwd, '.agents/skills/extra')
  mkdirSync(extra, { recursive: true })
  writeFileSync(join(extra, '.atlas-skill.json'), '{}\n')
}

function expectMatchesSync(cwd: string, expectedFile: RegExp) {
  const sync = run(cwd, 'sync', '--dry-run')
  expect(sync.code).toBe(1)

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(sync.code)
  expect(doctor.stderr).toBe('')
  expect(doctor.stdout).toMatch(expectedFile)
  expect(doctor.stdout).toContain(syncMessage(sync))
  expect(doctor.stdout).toContain('Skill copy "extra"')

  return { sync, doctor }
}

// A pending update journal does not stop sync from reading the selected
// copy's SKILL.md, so doctor fails with sync's message instead of warning.
test.skipIf(skipAccess)(
  'doctor matches sync when an interrupted update leaves a pending journal and SKILL.md is unreadable',
  () => {
    const cwd = fixture()
    const source = localSkill(cwd)
    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    addExtraCopy(cwd)

    writeFileSync(
      join(source, 'SKILL.md'),
      '---\nname: review-check\ndescription: Checks review findings.\n---\nUpdated.\n',
    )

    interrupt(
      cwd,
      'installSkillLines(process.cwd(), "./review-check", { scope: "project", hosts: ["codex"] }, undefined, { afterStagedFile: () => process.exit(75) })',
    )

    const skillFile = join(cwd, '.agents/skills/review-check/SKILL.md')

    withoutAccess(skillFile, () => {
      expectMatchesSync(cwd, /✗ \.agents\/skills\/review-check\/SKILL\.md/)
    })
  },
)

// A leftover copy that holds another selected skill's only source through a
// link gets no delete command, even after an unstarted removal record.
test('doctor prints no delete command for a leftover copy holding another selected skill source', () => {
  const cwd = fixture()
  localSkill(cwd)
  success(cwd, 'init')
  success(cwd, 'skill', 'add', './review-check', '--host', 'codex')

  const tempParent = join(cwd, 'temp-parent')
  const tempInner = join(tempParent, 'inner-skill')
  mkdirSync(tempInner, { recursive: true })

  writeFileSync(
    join(tempInner, 'SKILL.md'),
    '---\nname: inner-skill\ndescription: Inner skill.\n---\nBody.\n',
  )

  const link = join(cwd, 'inner-parent')
  symlinkSync(tempParent, link)
  success(cwd, 'skill', 'add', './inner-parent/inner-skill', '--host', 'codex')
  interruptRemoval(cwd, 'afterStaging')

  const skillsPath = join(cwd, 'atlas.skills.json')
  const state = JSON.parse(readFileSync(skillsPath, 'utf8'))
  delete state.skills['review-check']
  writeFileSync(skillsPath, JSON.stringify(state, null, 2) + '\n')

  const copy = join(cwd, '.agents/skills/review-check')
  renameSync(tempInner, join(copy, 'inner-skill'))
  rmSync(link)
  symlinkSync(copy, link)

  const doctor = run(cwd, 'doctor')
  expect(doctor.code).toBe(0)
  expect(doctor.stderr).toBe('')

  expect(doctor.stdout).toContain(
    '.agents/skills/review-check/.atlas-skill.json',
  )

  expect(doctor.stdout).toContain(
    'This folder holds the source of the selected skill "inner-skill". Leave it in place.',
  )

  expect(doctor.stdout).not.toContain('rm -r')
  expect(doctor.stdout).not.toContain('Remove-Item')
})

// On a case-insensitive disk, renaming an unrecorded copy only in letter case
// does not hide an unreadable SKILL.md from sync, so doctor fails with sync's
// message using the selected route spelling.
test.skipIf(!ignoresCase || skipAccess)(
  'doctor matches sync for a case-only renamed unrecorded copy with an unreadable SKILL.md',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    addExtraCopy(cwd)

    rmSync(join(cwd, '.atlas/skill-installs.json'))
    const lockPath = join(cwd, 'atlas.skills.lock.json')
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
    delete lock.skills['review-check'].paths
    writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n')

    const renamed = join(cwd, '.agents/skills/Review-Check')
    renameSync(join(cwd, '.agents/skills/review-check'), renamed)

    withoutAccess(join(renamed, 'SKILL.md'), () => {
      expectMatchesSync(cwd, /✗ \.agents\/skills\/review-check\/SKILL\.md/)
    })
  },
)

// Denied content reads on an installed copy's ownership marker fail doctor
// with sync's exact message.
test.skipIf(skipAccess)(
  'doctor matches sync when an installed copy marker denies content reads',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    addExtraCopy(cwd)

    const markerFile = join(
      cwd,
      '.agents/skills/review-check/.atlas-skill.json',
    )

    withoutAccess(markerFile, () => {
      const { sync } = expectMatchesSync(
        cwd,
        /✗ \.agents\/skills\/review-check\/SKILL\.md/,
      )

      expect(sync.stderr).toContain(
        `Atlas cannot read ${shownPath(markerFile)}.`,
      )

      expect(sync.stderr).not.toContain('EACCES:')
    })
  },
)

// Denied attribute reads on a retiring copy's ownership marker share sync's
// retirement check and fail with sync's exact message.
test.skipIf(skipAttributes)(
  'doctor matches sync when a retiring copy marker denies attribute reads',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    selectProjectHosts(cwd, ['claude'])
    addExtraCopy(cwd)

    const markerFile = join(
      cwd,
      '.agents/skills/review-check/.atlas-skill.json',
    )

    withoutAttributes([markerFile], () => {
      const { sync } = expectMatchesSync(
        cwd,
        /✗ \.agents\/skills\/review-check\/\.atlas-skill\.json/,
      )

      expect(syncMessage(sync)).toContain('Skill "review-check" did not sync.')
    })
  },
)

// An unrecorded selected copy folder without access fails doctor with sync's
// message, and a retiring recorded copy folder without access or search
// permission also fails with sync's exact message.
test.skipIf(skipAccess)(
  'doctor matches sync for an unrecorded or retiring copy folder without access',
  () => {
    const unrecorded = fixture()
    localSkill(unrecorded)
    success(unrecorded, 'init')
    success(unrecorded, 'skill', 'add', './review-check', '--host', 'codex')
    addExtraCopy(unrecorded)
    rmSync(join(unrecorded, '.atlas/skill-installs.json'))
    const lockPath = join(unrecorded, 'atlas.skills.lock.json')
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
    delete lock.skills['review-check'].paths
    writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n')

    withoutAccess(join(unrecorded, '.agents/skills/review-check'), () => {
      expectMatchesSync(unrecorded, /✗ \.agents\/skills\/review-check/)
    })

    const retiring = fixture()
    localSkill(retiring)
    success(retiring, 'init')
    success(retiring, 'skill', 'add', './review-check', '--host', 'codex')
    selectProjectHosts(retiring, ['claude'])
    addExtraCopy(retiring)

    withoutAccess(join(retiring, '.agents/skills/review-check'), () => {
      expectMatchesSync(retiring, /✗ \.agents\/skills\/review-check/)
    })
  },
)

// When a retiring copy folder cannot be searched while its own path still
// resolves (as with mode 000 on Linux or mode 444 on macOS), doctor runs
// sync's retirement check and prints sync's exact message.
test.skipIf(skipModeBits)(
  'doctor matches sync for an unsearchable retiring copy folder whose route resolves',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    selectProjectHosts(cwd, ['claude'])
    addExtraCopy(cwd)

    const copy = join(cwd, '.agents/skills/review-check')
    chmodSync(copy, 0o444)

    try {
      const { sync } = expectMatchesSync(
        cwd,
        /✗ \.agents\/skills\/review-check/,
      )

      expect(syncMessage(sync)).toContain('Skill "review-check" did not sync.')
    } finally {
      chmodSync(copy, 0o755)
    }
  },
)

// Doctor plans the retiring copy from its install record, as sync does. The
// unreadable marker stops that retirement, which sync reaches after the
// blocked target, so doctor reports it as the next stop.
test.skipIf(skipModeBits)(
  'doctor plans an unreadable retiring marker from its install record behind a blocked target',
  () => {
    const { cwd, copy } = skillsSupport.installedCopy('project')
    selectProjectHosts(cwd, ['codex'])
    const target = join(cwd, '.agents/skills/review-check')
    mkdirSync(target, { recursive: true })
    chmodSync(copy, 0o444)

    try {
      const sync = run(cwd, 'sync', '--dry-run')
      expect(sync.code).toBe(1)
      expect(sync.stderr).toContain('An unmanaged skill exists')

      const doctor = run(cwd, 'doctor')
      expect(doctor.code).toBe(sync.code)
      expect(doctor.stdout).toContain(syncMessage(sync))
      expect(doctor.stdout).not.toContain('holds an Atlas ownership file')
      expect(doctor.stdout).not.toContain('rm -r')

      rmSync(target, { recursive: true })
      const retirement = syncMessage(run(cwd, 'sync', '--dry-run'))
      expect(retirement).toContain('Skill "review-check" did not sync.')
      mkdirSync(target)

      expect(doctor.stdout).toMatch(
        diagnosticRow(
          'warn',
          '.claude/skills/review-check',
          `atlas sync stops at .agents/skills/review-check/SKILL.md first. After you fix it, atlas sync stops here. ${retirement}`,
        ),
      )
    } finally {
      chmodSync(copy, 0o755)
    }
  },
)

// When an unreadable SKILL.md sits behind a marker naming another source,
// doctor uses sync's install check order so the source mismatch comes first.
test.skipIf(skipAccess)(
  'doctor reports a wrong-source marker ahead of an unreadable SKILL.md',
  () => {
    const cwd = fixture()
    localSkill(cwd)
    success(cwd, 'init')
    success(cwd, 'skill', 'add', './review-check', '--host', 'codex')
    addExtraCopy(cwd)

    const markerPath = join(
      cwd,
      '.agents/skills/review-check/.atlas-skill.json',
    )

    const marker = JSON.parse(readFileSync(markerPath, 'utf8'))
    marker.source = './other-source'
    writeFileSync(markerPath, JSON.stringify(marker, null, 2) + '\n')

    withoutAccess(join(cwd, '.agents/skills/review-check/SKILL.md'), () => {
      const { sync } = expectMatchesSync(
        cwd,
        /✗ \.agents\/skills\/review-check\/SKILL\.md/,
      )

      expect(syncMessage(sync)).toContain(
        'belongs to a different skill source.',
      )
    })
  },
)

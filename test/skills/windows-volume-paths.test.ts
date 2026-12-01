import { basename, join, parse } from 'node:path'
import { tmpdir } from 'node:os'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  homesSupport,
  skillsSupport,
  windowsDrivesSupport,
} from '../support/index.ts'

const { test } = homesSupport
const { fixture, homeFixture, localSkill, run } = skillsSupport

const {
  substProbe,
  shareProbe,
  adminShare,
  systemVolume,
  administrator,
  skipReason,
  skippedName,
} = windowsDrivesSupport

// Each case reaches one folder through two Windows spellings: a subst or
// mapped drive, a junction to a volume GUID path, or a folder mount. Atlas
// must refuse guidance that lands in the skill copy's real folder however
// the path is spelled.

function windows(...args: string[]) {
  const result = Bun.spawnSync(['cmd', '/c', ...args])
  expect(result.stderr.toString()).toBe('')
  expect(result.exitCode).toBe(0)
}

// The path below the drive root, such as \Users\u\home.
function belowRoot(path: string) {
  return path.slice(parse(path).root.length - 1)
}

// A personal profile in home with review-check installed for Codex and both
// Claude and Codex selected, so ~/.claude/CLAUDE.md is a guidance target.
function profile(home: string) {
  const cwd = fixture()
  localSkill(cwd)
  const scope = ['--scope', 'user', '--home', home]
  expect(run(cwd, 'init', ...scope).code).toBe(0)

  const added = run(
    cwd,
    'skill',
    'add',
    './review-check',
    '--host',
    'codex',
    ...scope,
  )

  expect(added.stderr).toBe('')
  expect(added.code).toBe(0)
  const manifest = join(home, '.atlas/atlas.json')

  writeFileSync(
    manifest,
    JSON.stringify({
      ...JSON.parse(readFileSync(manifest, 'utf8')),
      hosts: ['claude', 'codex'],
    }),
  )

  return { cwd, scope, copy: join(home, '.agents/skills/review-check') }
}

function refused(result: ReturnType<typeof run>) {
  expect(result.stderr).toContain('overlaps skill path')
  expect(result.code).toBe(1)
}

const substSkip = skipReason(substProbe)

// The home is a subst drive. The copy became a link whose rooted target
// names the home's own .claude folder on the real volume, so guidance at
// W:\.claude\CLAUDE.md would land in the folder the copy link leads to.
const rootedName =
  'guidance through a subst home into a rooted copy target is refused'

test.skipIf(substSkip !== undefined)(skippedName(rootedName, substSkip), () => {
  const real = homeFixture()
  const { drive } = substProbe as { drive: string }
  windows('subst', drive, real)

  try {
    const home = `${drive}\\`
    const { cwd, scope, copy } = profile(home)
    rmSync(copy, { recursive: true })
    windows('mklink', '/D', copy, `${belowRoot(real)}\\.claude`)

    refused(run(cwd, 'add', 'agent-workflow', ...scope))
    expect(existsSync(join(real, '.claude/CLAUDE.md'))).toBe(false)
  } finally {
    Bun.spawnSync(['subst', drive, '/d'])
  }
})

// Windows reads a relative target from the real folder of the link, so on a
// subst drive its ".." climbs above the drive's root, back into the home.
const relativeName =
  'guidance through a subst home into a relative copy target is refused'

test.skipIf(substSkip !== undefined)(
  skippedName(relativeName, substSkip),
  () => {
    const real = homeFixture()
    const { drive } = substProbe as { drive: string }
    windows('subst', drive, real)

    try {
      const home = `${drive}\\`
      const { cwd, scope, copy } = profile(home)
      rmSync(copy, { recursive: true })
      const target = `..\\..\\..\\${basename(real)}\\.claude`
      windows('mklink', '/D', copy, target)

      refused(run(cwd, 'add', 'agent-workflow', ...scope))
      expect(existsSync(join(real, '.claude/CLAUDE.md'))).toBe(false)
    } finally {
      Bun.spawnSync(['subst', drive, '/d'])
    }
  },
)

const volumeSkip =
  systemVolume === undefined ? 'mountvol gives no volume GUID' : undefined

// The copy became a junction to a volume GUID path. Windows follows it while
// the JavaScript realpath reports the junction as a plain folder, so
// guidance linked to the real folder must be refused.
const workingName =
  'guidance into the target of a working volume GUID junction is refused'

test.skipIf(volumeSkip !== undefined)(
  skippedName(workingName, volumeSkip),
  () => {
    const home = homeFixture()
    const { cwd, scope, copy } = profile(home)
    rmSync(copy, { recursive: true })
    const realCopy = join(home, 'real-copy')
    mkdirSync(realCopy)
    writeFileSync(join(realCopy, 'SKILL.md'), 'Real copy.\n')
    const target = `${systemVolume}${belowRoot(realCopy).slice(1)}`
    windows('mklink', '/J', copy, target)
    mkdirSync(join(home, '.claude'))
    symlinkSync(join(realCopy, 'SKILL.md'), join(home, '.claude/CLAUDE.md'))

    refused(run(cwd, 'add', 'agent-workflow', ...scope))

    expect(readFileSync(join(realCopy, 'SKILL.md'), 'utf8')).toBe(
      'Real copy.\n',
    )
  },
)

// A junction to a missing folder on a volume GUID path is missing to every
// JavaScript call, so its target comes from the junction's reparse data.
const brokenName =
  'guidance that would create the target of a broken volume GUID junction is refused'

test.skipIf(volumeSkip !== undefined)(
  skippedName(brokenName, volumeSkip),
  () => {
    const home = homeFixture()
    const { cwd, scope, copy } = profile(home)
    rmSync(copy, { recursive: true })
    const target = `${systemVolume}${belowRoot(home).slice(1)}\\.claude`
    windows('mklink', '/J', copy, target)

    refused(run(cwd, 'add', 'agent-workflow', ...scope))
    expect(existsSync(join(home, '.claude/CLAUDE.md'))).toBe(false)
  },
)

const mountSkip =
  volumeSkip ??
  (administrator ? undefined : 'mountvol needs administrator rights')

// The home is reached through a folder mount of the system volume. The
// mount folder lives outside every test fixture, and the test removes it
// only after mountvol takes the mount away, because a recursive delete
// through a mount of the system volume would empty that volume.
const mountName =
  'guidance through a folder-mounted home into a rooted copy target is refused'

test.skipIf(mountSkip !== undefined)(skippedName(mountName, mountSkip), () => {
  const real = homeFixture()
  const holder = realpathSync(mkdtempSync(join(tmpdir(), 'atlas-mount-')))
  const mount = join(holder, 'm')
  mkdirSync(mount)
  windows('mountvol', mount, systemVolume!)

  try {
    const home = join(mount, belowRoot(real).slice(1))
    const { cwd, scope, copy } = profile(home)
    rmSync(copy, { recursive: true })
    windows('mklink', '/D', copy, `${belowRoot(real)}\\.claude`)

    refused(run(cwd, 'add', 'agent-workflow', ...scope))
    expect(existsSync(join(real, '.claude/CLAUDE.md'))).toBe(false)
  } finally {
    const removed = Bun.spawnSync(['mountvol', mount, '/D'])

    if (removed.exitCode === 0) {
      rmdirSync(mount)
      rmdirSync(holder)
    }
  }
})

const shareSkip = skipReason(shareProbe)

// The home is a mapped drive to the system drive's admin share, and Claude's
// guidance file links to the copy through the share's UNC path. Atlas
// refused this before as a write outside the home, and still refuses it.
const shareName =
  'guidance linked through a share into a copy on a mapped home is refused'

test.skipIf(shareSkip !== undefined)(skippedName(shareName, shareSkip), () => {
  const real = homeFixture()
  const { drive } = shareProbe as { drive: string }
  windows('net', 'use', drive, adminShare)

  try {
    const home = `${drive}${belowRoot(real)}`
    const { cwd, scope, copy } = profile(home)
    const skill = join(copy, 'SKILL.md')
    const before = readFileSync(skill, 'utf8')
    mkdirSync(join(home, '.claude'))

    symlinkSync(
      `${adminShare}${belowRoot(skill)}`,
      join(home, '.claude/CLAUDE.md'),
    )

    const result = run(cwd, 'add', 'agent-workflow', ...scope)
    expect(result.code).toBe(1)
    expect(readFileSync(skill, 'utf8')).toBe(before)
  } finally {
    Bun.spawnSync(['net', 'use', drive, '/delete', '/y'])
  }
})

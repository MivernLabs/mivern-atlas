import { basename, join, parse, win32 } from 'node:path'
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
import { childEnvironment } from '../../support/child-environment.ts'
import { skillsSupport } from '../../support/index.ts'
import {
  adminShare,
  mountSkip,
  shareProbe,
  skipReason,
  substProbe,
  systemVolume,
  unmountedVolume,
  windowsOnly,
  windowsTest,
} from '../../support/windows-drives.ts'
import { windowsVolumeCalls } from '../../../src/files/index.ts'
import { linkFolderOnDisk } from '../../../src/skills/windows-link-path.ts'

const { fixture, homeFixture, localSkill, run } = skillsSupport

// Each case reaches one folder through two Windows spellings: a subst or
// mapped drive, a junction to a volume GUID path, or a folder mount. Atlas
// must refuse guidance that lands in the skill copy's real folder however
// the path is spelled.

function windows(...args: string[]) {
  const result = Bun.spawnSync(['cmd', '/c', ...args], {
    env: childEnvironment({}),
  })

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

// Mounts volume at a new folder outside every test fixture, runs body with
// that folder, and takes the mount away again. A mount of a volume reads as
// a plain folder, and a recursive delete through it would empty the volume,
// so the folder is removed with rmdir only after mountvol takes the mount
// away, and a failed unmount stops the test with the command that ends it.
function withMount(volume: string, body: (mount: string) => void) {
  const holder = realpathSync(mkdtempSync(join(tmpdir(), 'atlas-mount-')))
  const mount = join(holder, 'm')
  mkdirSync(mount)

  const mounted = Bun.spawnSync(['mountvol', mount, volume], {
    env: childEnvironment({}),
  })

  if (mounted.exitCode !== 0) {
    rmdirSync(mount)
    rmdirSync(holder)

    throw new Error(
      `mountvol could not mount ${volume}: ${mounted.stdout.toString()}${mounted.stderr.toString()}`,
    )
  }

  try {
    body(mount)
  } finally {
    const removed = Bun.spawnSync(['mountvol', mount, '/D'], {
      env: childEnvironment({}),
    })

    if (removed.exitCode !== 0)
      throw new Error(
        `Could not unmount ${mount}. Run "mountvol ${mount} /D" before deleting it.`,
      )

    rmdirSync(mount)
    rmdirSync(holder)
  }
}

const substSkip = skipReason(substProbe())

// The home is a subst drive. The copy became a link whose rooted target
// names the home's own .claude folder on the real volume, so guidance at
// W:\.claude\CLAUDE.md would land in the folder the copy link leads to.
windowsTest(
  'guidance through a subst home into a rooted copy target is refused',
  substSkip,
  () => {
    const real = homeFixture()
    const { drive } = substProbe() as { drive: string }
    windows('subst', drive, real)

    try {
      const home = `${drive}\\`
      const { cwd, scope, copy } = profile(home)
      rmSync(copy, { recursive: true })
      windows('mklink', '/D', copy, `${belowRoot(real)}\\.claude`)

      refused(run(cwd, 'add', 'agent-workflow', ...scope))
      expect(existsSync(join(real, '.claude/CLAUDE.md'))).toBe(false)
    } finally {
      Bun.spawnSync(['subst', drive, '/d'], { env: childEnvironment({}) })
    }
  },
)

// Windows reads a relative target from the real folder of the link, so on a
// subst drive its ".." climbs above the drive's root, back into the home.
windowsTest(
  'guidance through a subst home into a relative copy target is refused',
  substSkip,
  () => {
    const real = homeFixture()
    const { drive } = substProbe() as { drive: string }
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
      Bun.spawnSync(['subst', drive, '/d'], { env: childEnvironment({}) })
    }
  },
)

// The copy became a link to a folder on a subst drive, and the subst then
// went away. A drive letter that no longer exists is missing, as a broken
// link is, so guidance goes on.
windowsTest(
  'a copy link to a drive letter that no longer exists does not stop guidance',
  substSkip,
  () => {
    const home = homeFixture()
    const { cwd, scope, copy } = profile(home)
    const { drive } = substProbe() as { drive: string }
    windows('subst', drive, homeFixture())

    try {
      rmSync(copy, { recursive: true })
      windows('mklink', '/D', copy, `${drive}\\review-check`)
    } finally {
      Bun.spawnSync(['subst', drive, '/d'], { env: childEnvironment({}) })
    }

    expect(existsSync(`${drive}\\`)).toBe(false)
    const added = run(cwd, 'add', 'agent-workflow', ...scope)
    expect(added.stderr).toBe('')
    expect(added.code).toBe(0)
  },
)

const volume = systemVolume()

const volumeSkip =
  volume === undefined ? 'mountvol gives no volume GUID' : undefined

// The copy became a junction to a volume GUID path. Windows follows it while
// the JavaScript realpath reports the junction as a plain folder, so
// guidance linked to the real folder must be refused.
windowsTest(
  'guidance into the target of a working volume GUID junction is refused',
  volumeSkip,
  () => {
    const home = homeFixture()
    const { cwd, scope, copy } = profile(home)
    rmSync(copy, { recursive: true })
    const realCopy = join(home, 'real-copy')
    mkdirSync(realCopy)
    writeFileSync(join(realCopy, 'SKILL.md'), 'Real copy.\n')
    windows('mklink', '/J', copy, `${volume}${belowRoot(realCopy).slice(1)}`)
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
windowsTest(
  'guidance that would create the target of a broken volume GUID junction is refused',
  volumeSkip,
  () => {
    const home = homeFixture()
    const { cwd, scope, copy } = profile(home)
    rmSync(copy, { recursive: true })
    const target = `${volume}${belowRoot(home).slice(1)}\\.claude`
    windows('mklink', '/J', copy, target)

    refused(run(cwd, 'add', 'agent-workflow', ...scope))
    expect(existsSync(join(home, '.claude/CLAUDE.md'))).toBe(false)
  },
)

// A junction loop has no real path, as a link loop has none, so it keeps its
// own spelling and the guidance write goes on.
windowsTest(
  'a junction to itself at a copy path does not stop guidance',
  windowsOnly,
  () => {
    const home = homeFixture()
    const { cwd, scope, copy } = profile(home)
    rmSync(copy, { recursive: true })
    windows('mklink', '/J', copy, copy)

    const added = run(cwd, 'add', 'agent-workflow', ...scope)
    expect(added.stderr).toBe('')
    expect(added.code).toBe(0)
  },
)

// A copy below a skills folder that links to itself is reached only through
// the loop, which neither stops guidance.
windowsTest(
  'a copy below a looping skills folder does not stop guidance',
  windowsOnly,
  () => {
    const home = homeFixture()
    const { cwd, scope } = profile(home)
    const skills = join(home, '.agents/skills')
    rmSync(skills, { recursive: true })
    windows('mklink', '/D', skills, skills)

    const added = run(cwd, 'add', 'agent-workflow', ...scope)
    expect(added.stderr).toBe('')
    expect(added.code).toBe(0)
  },
)

const systemMountSkip = volumeSkip ?? mountSkip()

// The home is reached through a folder mount of the system volume.
windowsTest(
  'guidance through a folder-mounted home into a rooted copy target is refused',
  systemMountSkip,
  () => {
    const real = homeFixture()

    withMount(volume!, (mount) => {
      const home = join(mount, belowRoot(real).slice(1))
      const { cwd, scope, copy } = profile(home)
      rmSync(copy, { recursive: true })
      windows('mklink', '/D', copy, `${belowRoot(real)}\\.claude`)

      refused(run(cwd, 'add', 'agent-workflow', ...scope))
      expect(existsSync(join(real, '.claude/CLAUDE.md'))).toBe(false)
    })
  },
)

const efi = unmountedVolume()

const efiSkip =
  (efi === undefined ? 'no volume without a mount point' : undefined) ??
  mountSkip()

// A second volume mounted at a folder, such as the EFI partition: the root
// of the volume that holds a path inside it is the mount folder, not the
// drive root. FAT holds no links, so the test reads the root only.
windowsTest(
  'a path inside a folder-mounted second volume has the mount folder as its root',
  efiSkip,
  () => {
    withMount(efi!, (mount) => {
      const inside = join(mount, 'EFI')
      const root = windowsVolumeCalls(inside).volumePath(inside)

      expect(win32.basename(root)).toBe(basename(mount))
      expect(root).not.toBe(parse(mount).root)
      expect(linkFolderOnDisk(inside).root()).toBe(root)
    })
  },
)

const shareSkip = skipReason(shareProbe())

// The home is a mapped drive to the system drive's admin share, and Claude's
// guidance file links to the copy through the share's UNC path. Atlas
// refused this before as a write outside the home, and still refuses it.
windowsTest(
  'guidance linked through a share into a copy on a mapped home is refused',
  shareSkip,
  () => {
    const real = homeFixture()
    const { drive } = shareProbe() as { drive: string }
    windows('net', 'use', drive, adminShare, '/persistent:no')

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
      Bun.spawnSync(['net', 'use', drive, '/delete', '/y'], {
        env: childEnvironment({}),
      })
    }
  },
)

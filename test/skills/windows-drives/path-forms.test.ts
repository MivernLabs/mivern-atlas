import { join, parse, win32 } from 'node:path'
import {
  chmodSync,
  mkdirSync,
  readlinkSync,
  realpathSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { childEnvironment } from '../../support/child-environment.ts'
import { homesSupport, shownPath } from '../../support/index.ts'
import {
  substProbe,
  skipReason,
  systemVolume,
  windowsTest,
} from '../../support/windows-drives.ts'
import { pathForms, walkPathForms } from '../../../src/skills/path-forms.ts'
import {
  windowsLinkAliases,
  windowsLinkPath,
  windowsTarget,
} from '../../../src/skills/windows-link-path.ts'
import { mountRoot, windowsSpelling } from '../../../src/files/index.ts'

const { test, directory } = homesSupport

// A link folder whose volume root is its own drive and whose volume GUIDs
// map to the given roots, so the Windows path rules run on every system.
function linkFolder(folder: string, volumes: Record<string, string> = {}) {
  return {
    folder,
    real: () => folder,
    root: () => win32.parse(folder).root,
    volume: (name: string) =>
      Object.entries(volumes).find(
        ([key]) => key.toLowerCase() === name.toLowerCase(),
      )?.[1],
  }
}

// On Windows each form also appears in Windows's own spelling, after the
// forms themselves.
function expectForms(forms: string[], expected: string[]) {
  const spelled =
    process.platform === 'win32'
      ? expected.map((form) => windowsSpelling(form))
      : []

  expect(forms).toEqual([...new Set([...expected, ...spelled])])
}

function home() {
  const root = directory('atlas-path-forms-')
  mkdirSync(join(root, 'skills'))

  return root
}

test('a dangling link at the path keeps the link and its missing target', () => {
  const root = home()
  const copy = join(root, 'skills/review-check')
  symlinkSync(join(root, 'missing'), copy, 'dir')

  expectForms(pathForms(copy), [copy, join(root, 'missing')])
})

test('a dangling link above the path keeps the rest below its target', () => {
  const root = home()
  const link = join(root, 'agents')
  symlinkSync(join(root, 'gone/skills'), link, 'dir')
  const copy = join(link, 'review-check')

  expect(pathForms(copy)).toContain(join(root, 'gone/skills/review-check'))
})

test('a relative link target resolves from the folder that holds the link', () => {
  const root = home()
  const copy = join(root, 'skills/review-check')
  symlinkSync(join('..', 'hop'), copy, 'dir')

  expect(pathForms(copy)).toContain(join(root, 'hop'))
})

test('a chain of dangling links keeps every link and the last target', () => {
  const root = home()
  const copy = join(root, 'skills/review-check')
  symlinkSync(join('..', 'hop'), copy, 'dir')
  symlinkSync(join(root, '.claude'), join(root, 'hop'), 'dir')

  const forms = pathForms(copy)
  expect(forms).toContain(join(root, 'hop'))
  expect(forms).toContain(join(root, '.claude'))
})

test('a link that leads back to itself keeps the link', () => {
  const root = home()
  const copy = join(root, 'skills/review-check')
  symlinkSync(copy, copy, 'dir')

  expectForms(pathForms(copy), [copy])
})

test('a link through a file keeps the link and its target', () => {
  const root = home()
  writeFileSync(join(root, 'afile'), 'A file.\n')
  const copy = join(root, 'skills/review-check')
  symlinkSync(join(root, 'afile/sub'), copy, 'dir')

  expectForms(pathForms(copy), [copy, join(root, 'afile/sub')])
})

test('a path below a file keeps its recorded form', () => {
  const root = home()
  writeFileSync(join(root, 'skills/notes'), 'A file.\n')
  const path = join(root, 'skills/notes/previous')

  expectForms(pathForms(path), [path])
})

test('walkPathForms resolves a path under a file reached through a broken link', () => {
  const root = home()
  mkdirSync(join(root, 'real'))
  writeFileSync(join(root, 'real/afile'), 'A file.\n')
  symlinkSync(join(root, 'real'), join(root, 'via'), 'dir')

  const link = join(root, 'skills/review-check')
  symlinkSync(join(root, 'via/afile/sub'), link, 'dir')

  const throughBroken = walkPathForms(join(link, 'leaf'))
  expect(throughBroken.cycle).toBe(false)
  expect(throughBroken.unresolved).toBe(false)

  expectForms(throughBroken.forms, [
    join(link, 'leaf'),
    join(root, 'real/afile/sub/leaf'),
  ])

  const underLink = walkPathForms(join(root, 'via/afile/sub'))
  expect(underLink.cycle).toBe(false)
  expect(underLink.unresolved).toBe(false)

  expectForms(underLink.forms, [
    join(root, 'via/afile/sub'),
    join(root, 'real/afile/sub'),
  ])
})

// POSIX reads ".." after a link from the folder the link leads to. Windows
// reads ".." from the spelled path.
test.skipIf(process.platform === 'win32')(
  'a ".." in a link target climbs the folder a link leads to',
  () => {
    const root = home()
    mkdirSync(join(root, 'far/deep'), { recursive: true })
    symlinkSync(join(root, 'far/deep'), join(root, 'sub'), 'dir')
    const copy = join(root, 'skills/review-check')
    symlinkSync(`${root}/sub/../.claude`, copy, 'dir')

    const forms = pathForms(copy)
    expect(forms).toContain(join(root, 'far/.claude'))
    expect(forms).not.toContain(join(root, '.claude'))
  },
)

// A chain of links that ends at a missing path. The copy path is the first.
function chain(root: string, links: number) {
  const copy = join(root, 'skills/review-check')
  const hop = (index: number) => join(root, `hop${index}`)
  symlinkSync(hop(1), copy, 'dir')

  for (let index = 1; index < links; index++)
    symlinkSync(hop(index + 1), hop(index), 'dir')

  return copy
}

test('a chain of 40 links keeps the last target', () => {
  const root = home()

  expect(pathForms(chain(root, 40))).toContain(join(root, 'hop40'))
})

test('a chain of 41 links stops with a message', () => {
  const root = home()
  const copy = chain(root, 41)

  expect(() => pathForms(copy)).toThrow(
    `Atlas cannot resolve skill path ${shownPath(copy)} (ELOOP). It leads through more than 40 links. Shorten the chain of links, then rerun.`,
  )
})

test('a loop through two links keeps both links', () => {
  const root = home()
  const copy = join(root, 'skills/review-check')
  const other = join(root, 'other')
  symlinkSync(other, copy, 'dir')
  symlinkSync(copy, other, 'dir')

  expectForms(pathForms(copy), [copy, other])
})

test('walkPathForms marks a link revisited with a different remaining path as unresolved', () => {
  const root = home()
  const loop = join(root, 'loop')
  symlinkSync(join(loop, 'sub'), loop, 'dir')

  const walk = walkPathForms(join(loop, 'leaf'))

  expect(walk.unresolved).toBe(true)
  expect(walk.cycle).toBe(false)
  expectForms(walk.forms, [join(loop, 'leaf'), join(loop, 'sub/leaf')])
})

// POSIX climbs a ".." only through a folder that exists, so a ".." after a
// missing part, a broken link or a loop names no single path. The set keeps
// only the link, and the rest of the home stays writable.
const climbs: [string, (root: string) => void, string][] = [
  ['a missing folder', () => {}, 'gone/../.claude'],
  [
    'a broken link',
    (root) => symlinkSync(join(root, 'far/deep'), join(root, 'dang'), 'dir'),
    'dang/../.claude',
  ],
  [
    'a loop',
    (root) => {
      symlinkSync(join(root, 'loopB'), join(root, 'loopA'), 'dir')
      symlinkSync(join(root, 'loopA'), join(root, 'loopB'), 'dir')
    },
    'loopA/../x',
  ],
]

for (const [name, setup, target] of climbs)
  test.skipIf(process.platform === 'win32')(
    `a ".." after ${name} in a target keeps only the link`,
    () => {
      const root = home()
      mkdirSync(join(root, 'far'))
      setup(root)
      const copy = join(root, 'skills/review-check')
      symlinkSync(`${root}/${target}`, copy, 'dir')

      expectForms(pathForms(copy), [copy])
    },
  )

// A host folder above the recorded path is a link whose target climbs out
// of a link that leads to a missing folder.
test.skipIf(process.platform === 'win32')(
  'a ".." after a broken link above the path keeps only the link',
  () => {
    const root = home()
    mkdirSync(join(root, 'far'))
    symlinkSync(join(root, 'far/deep'), join(root, 'dang'), 'dir')
    symlinkSync(`${root}/dang/../agents`, join(root, 'hostlink'), 'dir')
    const copy = join(root, 'hostlink/skills/review-check')

    expectForms(pathForms(copy), [copy])
  },
)

// A relative target that climbs out of a missing folder back to the home
// must not protect the home itself.
test.skipIf(process.platform === 'win32')(
  'a relative target through a missing folder does not protect its parent',
  () => {
    const root = home()
    const copy = join(root, 'skills/review-check')
    symlinkSync('../../gone/..', copy, 'dir')

    expectForms(pathForms(copy), [copy])
  },
)

test.each([
  ['\\??\\C:\\x\\y', 'C:\\x\\y'],
  ['\\\\?\\C:\\x', 'C:\\x'],
  ['\\??\\UNC\\srv\\share\\x', '\\\\srv\\share\\x'],
  ['\\\\?\\UNC\\srv\\share', '\\\\srv\\share'],
  ['C:\\plain', 'C:\\plain'],
])('a Windows link target %p reads as %p', (text, target) => {
  expect(windowsTarget(text)).toBe(target)
})

// Windows reads ".." in a link target as text, so a ".." after a missing
// folder or a broken link still names one path there.
test.skipIf(process.platform !== 'win32')(
  'a ".." after a missing folder in a Windows target keeps the collapsed path',
  () => {
    const root = home()
    const copy = join(root, 'skills/review-check')
    symlinkSync('gone\\sub\\..', copy, 'dir')

    expect(pathForms(copy)).toContain(join(root, 'skills/gone'))
  },
)

test.skipIf(process.platform !== 'win32')(
  'a ".." after a broken link in a Windows target follows that link',
  () => {
    const root = home()
    symlinkSync(join(root, 'missing'), join(root, 'skills/b'), 'dir')
    const copy = join(root, 'skills/review-check')
    symlinkSync('b\\x\\..\\y', copy, 'dir')

    expect(pathForms(copy)).toContain(join(root, 'missing/y'))

    // Windows itself collapses the "..": with missing\y present and
    // missing\x absent, the link leads to missing\y.
    const target = join(root, 'missing/y')
    mkdirSync(target, { recursive: true })

    try {
      expect(realpathSync.native(copy)).toBe(realpathSync.native(target))
    } finally {
      rmSync(join(root, 'missing'), { recursive: true })
    }
  },
)

// Windows reports a junction's target with a \??\ prefix.
test.skipIf(process.platform !== 'win32')(
  'a junction to a missing folder keeps its target',
  () => {
    const root = home()
    const copy = join(root, 'skills/review-check')
    symlinkSync(join(root, 'missing'), copy, 'junction')

    expect(pathForms(copy)).toContain(join(root, 'missing'))
  },
)

// Mode bits do not deny access on Windows or to root.
const modesIgnored = process.platform === 'win32' || process.getuid?.() === 0

test.skipIf(modesIgnored)(
  'a folder Atlas may not search stops with a message',
  () => {
    const root = home()
    const skills = join(root, 'skills')
    const copy = join(skills, 'review-check')
    mkdirSync(copy)
    chmodSync(skills, 0)

    try {
      expect(() => pathForms(copy)).toThrow(
        `Atlas cannot resolve skill path ${shownPath(copy)} (EACCES). Give Atlas access to every folder along that path, then rerun.`,
      )
    } finally {
      chmodSync(skills, 0o755)
    }
  },
)

test.each([
  [
    'C:\\Users\\u\\.agents\\skills',
    '\\Users\\u\\.claude',
    'C:\\Users\\u\\.claude',
  ],
  ['D:\\work\\skills', '\\Users\\u\\.claude', 'D:\\Users\\u\\.claude'],
  ['D:\\work\\skills', '/Users/u/.claude', 'D:\\Users\\u\\.claude'],
  ['\\\\srv\\share\\skills', '\\x', '\\\\srv\\share\\x'],
  ['C:\\a', 'E:\\b', 'E:\\b'],
  ['C:\\a', 'b\\c', 'C:\\a\\b\\c'],
  ['C:\\a', '\\??\\C:\\b', 'C:\\b'],
  // Windows reads ".." in a target as text, also after a missing folder.
  ['C:\\a', 'gone\\sub\\..', 'C:\\a\\gone'],
  ['C:\\u\\.agents\\skills', '..\\..\\.codex\\new\\..', 'C:\\u\\.codex'],
  ['C:\\a', 'b\\x\\..\\y', 'C:\\a\\b\\y'],
  ['C:\\a', '\\gone\\..\\x', 'C:\\x'],
])('a Windows link in %p to %p names %p', (folder, text, path) => {
  expect(windowsLinkPath(text, linkFolder(folder))).toBe(path)
})

// A rooted target takes the root of the volume that really holds the link's
// folder, which differs from the folder's letter on a subst drive.
test('a rooted Windows target on a subst drive takes the real volume root', () => {
  const folder = { ...linkFolder('Z:\\links'), root: () => 'C:\\' }

  expect(windowsLinkPath('\\Users\\u\\.claude', folder)).toBe(
    'C:\\Users\\u\\.claude',
  )
})

// A link target also keeps the spellings that guidance destinations may use:
// a rooted target on the link folder's own letter, such as a mapped drive,
// and a relative target read from the folder's native real path, which
// climbs above a subst drive's root as Windows does.
test.each([
  ['\\Users\\u\\.claude', ['Z:\\Users\\u\\.claude']],
  ['..\\..\\up', ['C:\\base\\up']],
  ['x\\y', ['C:\\base\\s\\links\\x\\y']],
  ['C:\\x', []],
  ['\\??\\C:\\x', []],
  ['\\\\srv\\share\\x', []],
  ['D:x', []],
])('a Windows link in Z:\\links to %p also names %p', (text, aliases) => {
  const folder = {
    folder: 'Z:\\links',
    real: () => 'C:\\base\\s\\links',
    root: () => 'C:\\',
  }

  expect(windowsLinkAliases(text, folder)).toEqual(aliases)
})

// A relative target never climbs above the root of its volume, such as the
// folder a second volume is mounted at.
test('a relative Windows target in a folder-mounted volume stops at the mount', () => {
  const folder = {
    folder: 'C:\\mnt\\data\\skills',
    real: () => 'C:\\mnt\\data\\skills',
    root: () => 'C:\\mnt\\data\\',
  }

  expect(windowsLinkAliases('..\\..\\x', folder)).toEqual(['C:\\mnt\\data\\x'])
})

// A mount counts only as a drive or UNC path.
test.each([
  ['C:\\', 'C:\\'],
  ['D:\\mnt\\', 'D:\\mnt\\'],
  ['\\\\srv\\share\\', '\\\\srv\\share\\'],
  ['\\\\?\\Volume{12ab}\\', undefined],
  ['Volume{12ab}\\', undefined],
])('a mounted volume at %p has the root %p', (path, root) => {
  expect(mountRoot(path)).toBe(root)
})

// A volume GUID target takes the root where that volume is mounted.
test.each([
  ['\\??\\Volume{12ab-34cd}\\x\\y', 'D:\\x\\y'],
  ['\\\\?\\Volume{12ab-34cd}\\x', 'D:\\x'],
  ['\\??\\Volume{12AB-34CD}\\x\\..\\y', 'D:\\y'],
  ['\\??\\Volume{12ab-34cd}', 'D:\\'],
])('a Windows link target %p on a mounted volume names %p', (text, path) => {
  const folder = linkFolder('C:\\a', { 'Volume{12ab-34cd}': 'D:\\' })

  expect(windowsLinkPath(text, folder)).toBe(path)
})

// The current folder on another drive differs between processes, a UNC
// target without a share would read on the current drive, and no mounted
// volume has the GUID of a target. Atlas cannot map other device names to
// a drive.
test.each([
  'D:x',
  'D:',
  '\\\\srv',
  '\\\\srv\\',
  '\\??\\UNC\\srv',
  '\\??\\Volume{0000-0000}\\x',
  '\\??\\GLOBALROOT\\Device\\HarddiskVolume3\\x',
  '\\??\\HarddiskVolume3\\x',
  '\\??\\Volume{12ab}x',
])('a Windows link target %p names no single path', (text) => {
  expect(windowsLinkPath(text, linkFolder('C:\\a'))).toBeUndefined()
})

// Windows reads a target rooted at "\" from the drive of the folder that
// holds the link. The link stays on the system drive, and the test runs
// Atlas from a drive that subst maps to a temporary folder, so the two
// drives differ on a runner with one disk.
const substSkip = skipReason(substProbe())

const rootedName =
  'a rooted link target takes the drive of the folder that holds the link'

windowsTest(rootedName, substSkip, () => {
  const root = home()
  const copy = join(root, 'skills/review-check')
  const missing = join(root, 'missing')
  const rooted = missing.slice(parse(root).root.length - 1)

  const made = Bun.spawnSync(['cmd', '/c', 'mklink', '/D', copy, rooted], {
    env: childEnvironment({}),
  })

  expect(made.exitCode).toBe(0)
  expect(readlinkSync(copy)).toBe(rooted)

  const { drive } = substProbe() as { drive: string }

  const mapped = Bun.spawnSync(['subst', drive, directory('atlas-subst-')], {
    env: childEnvironment({}),
  })

  expect(mapped.exitCode).toBe(0)
  const cwd = process.cwd()

  try {
    process.chdir(`${drive}\\`)

    const forms = pathForms(copy)
    expect(forms).toContain(missing)
    expect(forms).not.toContain(`${drive}${rooted}`)

    // Windows itself follows the link to the folder on the link's drive.
    mkdirSync(missing)
    expect(realpathSync.native(copy)).toBe(realpathSync.native(missing))
    rmdirSync(missing)
  } finally {
    process.chdir(cwd)
    Bun.spawnSync(['subst', drive, '/d'], { env: childEnvironment({}) })
  }
})

// Windows reads a rooted target in a link on a subst drive against the real
// volume, never the subst letter. The target folder also exists under the
// subst folder, so the native check shows which one Windows picks.
const substLinkName =
  'a rooted target in a link on a subst drive takes the real volume root'

windowsTest(substLinkName, substSkip, () => {
  const root = home()
  const missing = join(root, 'missing')
  const rooted = missing.slice(parse(root).root.length - 1)
  const substFolder = directory('atlas-subst-')
  const { drive } = substProbe() as { drive: string }

  const mapped = Bun.spawnSync(['subst', drive, substFolder], {
    env: childEnvironment({}),
  })

  expect(mapped.exitCode).toBe(0)

  try {
    const link = `${drive}\\links\\review-check`
    mkdirSync(`${drive}\\links`)

    const made = Bun.spawnSync(['cmd', '/c', 'mklink', '/D', link, rooted], {
      env: childEnvironment({}),
    })

    expect(made.exitCode).toBe(0)

    // The set also keeps the spelling on the subst letter.
    const forms = pathForms(link)
    expect(forms).toContain(missing)
    expect(forms).toContain(`${drive}${rooted}`)

    // With the folder on the real volume and none under the subst folder,
    // the link still leads to the real one.
    mkdirSync(missing)
    expect(pathForms(link)).toContain(missing)

    mkdirSync(join(substFolder, rooted), { recursive: true })
    expect(realpathSync.native(link)).toBe(realpathSync.native(missing))
    rmdirSync(missing)
  } finally {
    Bun.spawnSync(['subst', drive, '/d'], { env: childEnvironment({}) })
  }
})

const volumeName =
  'a volume GUID target takes the root where the volume is mounted'

const volume = systemVolume()

windowsTest(
  volumeName,
  volume === undefined ? 'mountvol gives no volume GUID' : undefined,
  () => {
    const root = home()
    const missing = join(root, 'missing')
    const below = missing.slice(parse(root).root.length)
    const copy = join(root, 'skills/review-check')
    const unknown = join(root, 'skills/unknown')

    const made = Bun.spawnSync(
      ['cmd', '/c', 'mklink', '/D', copy, `${volume}${below}`],
      { env: childEnvironment({}) },
    )

    expect(made.exitCode).toBe(0)
    expect(pathForms(copy)).toContain(missing)

    // A volume that no drive or folder mounts names no single path.
    const madeUnknown = Bun.spawnSync(
      [
        'cmd',
        '/c',
        'mklink',
        '/D',
        unknown,
        '\\\\?\\Volume{00000000-0000-0000-0000-000000000000}\\x',
      ],
      { env: childEnvironment({}) },
    )

    expect(madeUnknown.exitCode).toBe(0)
    expectForms(pathForms(unknown), [unknown])

    // Windows itself follows the link to the folder on that volume. The
    // JavaScript realpath cannot follow a volume GUID link even then, so the
    // set still reads its target.
    mkdirSync(missing)
    expect(realpathSync.native(copy)).toBe(realpathSync.native(missing))
    expect(pathForms(copy)).toContain(missing)
    rmdirSync(missing)
  },
)

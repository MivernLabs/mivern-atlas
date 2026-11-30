import { tmpdir } from 'node:os'
import { join, parse } from 'node:path'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readlinkSync,
  realpathSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, shownPath } from '../support/index.ts'
import {
  pathForms,
  windowsLinkPath,
  windowsTarget,
} from '../../src/skills/path-forms.ts'

const { test, directory } = homesSupport

function home() {
  const root = directory('atlas-path-forms-')
  mkdirSync(join(root, 'skills'))

  return root
}

test('a dangling link at the path keeps the link and its missing target', () => {
  const root = home()
  const copy = join(root, 'skills/review-check')
  symlinkSync(join(root, 'missing'), copy, 'dir')

  expect(pathForms(copy)).toEqual([copy, join(root, 'missing')])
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

  expect(pathForms(copy)).toEqual([copy])
})

test('a link through a file keeps the link and its target', () => {
  const root = home()
  writeFileSync(join(root, 'afile'), 'A file.\n')
  const copy = join(root, 'skills/review-check')
  symlinkSync(join(root, 'afile/sub'), copy, 'dir')

  expect(pathForms(copy)).toEqual([copy, join(root, 'afile/sub')])
})

test('a path below a file keeps its recorded form', () => {
  const root = home()
  writeFileSync(join(root, 'skills/notes'), 'A file.\n')
  const path = join(root, 'skills/notes/previous')

  expect(pathForms(path)).toEqual([path])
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

  expect(pathForms(copy)).toEqual([copy, other])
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

      expect(pathForms(copy)).toEqual([copy])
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

    expect(pathForms(copy)).toEqual([copy])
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

    expect(pathForms(copy)).toEqual([copy])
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
  expect(windowsLinkPath(folder, text)).toBe(path)
})

// The current folder on another drive differs between processes, and a UNC
// target without a share would read on the current drive.
test.each(['D:x', 'D:', '\\\\srv', '\\\\srv\\', '\\??\\UNC\\srv'])(
  'a Windows link target %p names no single path',
  (text) => {
    expect(windowsLinkPath('C:\\a', text)).toBeUndefined()
  },
)

// Windows reads a target rooted at "\" from the drive of the folder that
// holds the link. The link stays on the system drive, and the test runs
// Atlas from a drive that subst maps to a temporary folder, so the two
// drives differ on a runner with one disk. A link on a subst drive is #112.
// The drive letter that subst maps, found before the test registers so the
// test can skip with a reason. A letter that looks free can belong to a
// disconnected network drive, so each one is tried until a mapping works,
// and the probe removes that mapping right away.
const substProbe = ((): { drive: string } | { skip: string } => {
  if (process.platform !== 'win32') return { skip: 'Windows only' }

  for (const letter of 'ZYXWVUTSRQPONMLKJIHGFED') {
    const drive = `${letter}:`

    if (existsSync(`${drive}\\`)) continue

    let mapped

    try {
      mapped = Bun.spawnSync(['subst', drive, tmpdir()])
    } catch {
      return { skip: 'subst is not available' }
    }

    if (mapped.exitCode !== 0) continue

    Bun.spawnSync(['subst', drive, '/d'])

    return { drive }
  }

  return { skip: 'no drive letter maps with subst' }
})()

const substSkip = 'skip' in substProbe ? substProbe.skip : undefined

const rootedName =
  'a rooted link target takes the drive of the folder that holds the link'

test.skipIf(substSkip !== undefined)(
  process.platform === 'win32' && substSkip !== undefined
    ? `${rootedName} (skipped: ${substSkip})`
    : rootedName,
  () => {
    const root = home()
    const copy = join(root, 'skills/review-check')
    const missing = join(root, 'missing')
    const rooted = missing.slice(parse(root).root.length - 1)

    const made = Bun.spawnSync(['cmd', '/c', 'mklink', '/D', copy, rooted])
    expect(made.exitCode).toBe(0)
    expect(readlinkSync(copy)).toBe(rooted)

    const { drive } = substProbe as { drive: string }
    const mapped = Bun.spawnSync(['subst', drive, directory('atlas-subst-')])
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
      Bun.spawnSync(['subst', drive, '/d'])
    }
  },
)

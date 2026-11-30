import { join, parse } from 'node:path'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readlinkSync,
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

// The target climbs out of a link that leads to a missing folder.
test.skipIf(process.platform === 'win32')(
  'a ".." after a broken link in a target climbs the folder it leads to',
  () => {
    const root = home()
    symlinkSync(join(root, 'far/deep'), join(root, 'dang'), 'dir')
    const copy = join(root, 'skills/review-check')
    symlinkSync(`${root}/dang/../.claude`, copy, 'dir')

    const forms = pathForms(copy)
    expect(forms).toContain(join(root, 'far/.claude'))
    expect(forms).not.toContain(join(root, '.claude'))
  },
)

// A host folder above the recorded path is a link whose target climbs out
// of a link that leads to a missing folder.
test.skipIf(process.platform === 'win32')(
  'a ".." after a broken link above the path climbs the folder it leads to',
  () => {
    const root = home()
    mkdirSync(join(root, 'far'))
    symlinkSync(join(root, 'far/deep'), join(root, 'dang'), 'dir')
    symlinkSync(`${root}/dang/../agents`, join(root, 'hostlink'), 'dir')
    const copy = join(root, 'hostlink/skills/review-check')

    expect(pathForms(copy)).toContain(
      join(root, 'far/agents/skills/review-check'),
    )
  },
)

// The system reaches nothing through a loop, so the path keeps its spelling
// and the write goes on.
test.skipIf(process.platform === 'win32')(
  'a loop before ".." in a target keeps the spelled path',
  () => {
    const root = home()
    symlinkSync(join(root, 'loopB'), join(root, 'loopA'), 'dir')
    symlinkSync(join(root, 'loopA'), join(root, 'loopB'), 'dir')
    const copy = join(root, 'skills/review-check')
    symlinkSync(`${root}/loopA/../x`, copy, 'dir')

    expect(pathForms(copy)).toContain(join(root, 'x'))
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
  ['D:\\work\\skills', '/Users/u/.claude', 'D:/Users/u/.claude'],
  ['\\\\srv\\share\\skills', '\\x', '\\\\srv\\share\\x'],
  ['C:\\a', 'E:\\b', 'E:\\b'],
  ['C:\\a', 'b\\c', 'C:\\a\\b\\c'],
  ['C:\\a', '\\??\\C:\\b', 'C:\\b'],
])('a Windows link in %p to %p names %p', (folder, text, path) => {
  expect(windowsLinkPath(folder, text)).toBe(path)
})

// The current folder on another drive differs between processes.
test.each(['D:x', 'D:'])(
  'a drive-relative Windows link target %p names no single path',
  (text) => {
    expect(windowsLinkPath('C:\\a', text)).toBeUndefined()
  },
)

// Windows reads a target rooted at "\" from the drive of the folder that
// holds the link. Atlas runs from another drive when the runner has one,
// and from another folder otherwise.
test.skipIf(process.platform !== 'win32')(
  'a rooted link target takes the drive of the folder that holds the link',
  () => {
    const root = home()
    const copy = join(root, 'skills/review-check')
    const drive = parse(root).root
    const missing = join(root, 'missing')
    const rooted = missing.slice(drive.length - 1)

    const made = Bun.spawnSync(['cmd', '/c', 'mklink', '/D', copy, rooted])
    expect(made.exitCode).toBe(0)
    expect(readlinkSync(copy)).toBe(rooted)

    const other = ['C', 'D', 'E']
      .map((letter) => `${letter}:\\`)
      .find(
        (path) =>
          path.toUpperCase() !== drive.toUpperCase() && existsSync(path),
      )

    const cwd = process.cwd()
    process.chdir(other ?? join(root, 'skills'))

    try {
      const forms = pathForms(copy)
      expect(forms).toContain(missing)

      if (other !== undefined) expect(forms).not.toContain(join(other, rooted))
    } finally {
      process.chdir(cwd)
    }
  },
)

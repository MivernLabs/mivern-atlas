import { join } from 'node:path'
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { homesSupport, shownPath } from '../support/index.ts'
import { pathForms } from '../../src/skills/path-forms.ts'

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

test('a chain of more than 40 links stops with a message', () => {
  const root = home()
  const copy = join(root, 'skills/review-check')
  symlinkSync(join(root, 'hop0'), copy, 'dir')

  for (let hop = 0; hop < 41; hop++)
    symlinkSync(join(root, `hop${hop + 1}`), join(root, `hop${hop}`), 'dir')

  expect(() => pathForms(copy)).toThrow(
    `Atlas cannot resolve skill path ${shownPath(copy)} (ELOOP). It leads through more than 40 links. Shorten the chain of links, then rerun.`,
  )
})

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

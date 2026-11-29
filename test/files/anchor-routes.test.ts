import { mkdirSync, symlinkSync, writeFileSync, rmSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { afterEach, test, expect } from 'bun:test'
import { homesSupport, schemaSupport } from '../support/index.ts'

const { removeFixtures, directory } = homesSupport
const { put, runner, read } = schemaSupport

afterEach(removeFixtures)

function relativeRoute(from: string, to: string): string {
  return relative(from, to).split(sep).join('/')
}

test("routes that leave the home swap only the prefix shared with the home's spelling", () => {
  // Silverblue keeps homes in var/home and links home to it.
  const silverblue = directory('atlas-silverblue-')
  mkdirSync(join(silverblue, 'var/home/u/.codex'), { recursive: true })
  put(join(silverblue, 'var/home/shared/habits/1.0.0.md'), '# Shared\n')
  symlinkSync('var/home', join(silverblue, 'home'), 'dir')
  // A link elsewhere that points at an ordinary home, and a current link beside one.
  const other = directory('atlas-other-link-')
  mkdirSync(join(other, 'h/.atlas/catalog/habits'), { recursive: true })
  writeFileSync(join(other, 'h/.atlas/catalog/habits/1.0.0.md'), '# Other\n')
  mkdirSync(join(other, 'other'))
  symlinkSync(join(other, 'h'), join(other, 'other/hl'), 'dir')
  symlinkSync('h', join(other, 'current'), 'dir')

  const cases = [
    [join(silverblue, 'home/u'), join(silverblue, 'home/shared'), '../shared'],
    [
      join(other, 'h'),
      join(other, 'other/hl/.atlas/catalog'),
      relativeRoute(join(other, 'h'), join(other, 'other/hl/.atlas/catalog')),
    ],
    [
      join(other, 'h'),
      join(other, 'current/.atlas/catalog'),
      relativeRoute(join(other, 'h'), join(other, 'current/.atlas/catalog')),
    ],
  ]

  expect(cases[1]![2]).toBe('../other/hl/.atlas/catalog')
  expect(cases[2]![2]).toBe('../current/.atlas/catalog')
  // A linked parent at another depth: links/deep leads to real/a/b. The target
  // shares only links with the home's spelling, so the route climbs the real
  // folders, where main's relative(home, target) would climb the link's spelling.
  const parent = directory('atlas-deep-parent-')
  mkdirSync(join(parent, 'real/a/b/h/.codex'), { recursive: true })
  mkdirSync(join(parent, 'links'))
  symlinkSync(join(parent, 'real/a/b'), join(parent, 'links/deep'), 'dir')
  put(join(parent, 'links/other/habits/1.0.0.md'), '# Other\n')
  const deepHome = join(parent, 'links/deep/h')
  const deepTarget = join(parent, 'links/other')
  const swapped = relativeRoute(join(parent, 'real/a/b/h'), deepTarget)
  expect(swapped).toBe('../../../../links/other')
  expect(swapped).not.toBe(relativeRoute(deepHome, deepTarget))
  cases.push([deepHome, deepTarget, swapped])

  for (const [index, [home, target, expected]] of cases.entries()) {
    const run = runner(directory('atlas-cwd-'))
    expect(run('init', '--scope', 'user', '--home', home!).code).toBe(0)

    const added = run(
      'source',
      'add',
      'team',
      target!,
      '--scope',
      'user',
      '--home',
      home!,
    )

    expect(added.code).toBe(0)

    if (index === 0 || index === 3)
      expect(added.stderr).toContain('resolves outside ~/.atlas')
    else expect(added.stderr).toBe('')

    expect(JSON.parse(read(join(home!, '.atlas/atlas.json'))).sources).toEqual({
      team: expected,
    })

    rmSync(join(home!, '.atlas'), { recursive: true })
  }
})

test('the shared prefix stops at a drive root when two Windows paths share nothing', async () => {
  const { win32 } = await import('node:path')
  const { sharedPrefix } = await import('../../src/files/index.ts')
  expect(sharedPrefix('C:\\Users\\me', 'D:\\catalog', win32)).toBeUndefined()
  expect(sharedPrefix('C:\\Users\\me', 'C:\\catalog', win32)).toBe('C:\\')

  expect(sharedPrefix('C:\\Users\\me', 'C:\\Users\\shared', win32)).toBe(
    'C:\\Users',
  )
})

test('a local skill request on another Windows drive stays absolute', async () => {
  const { win32 } = await import('node:path')
  const { localRequest } = await import('../../src/files/index.ts')

  expect(localRequest('D:\\skills\\review-check', win32)).toBe(
    'D:\\skills\\review-check',
  )

  expect(localRequest('work/review-check', win32)).toBe('./work/review-check')
  expect(localRequest('.', win32)).toBe('./')
})

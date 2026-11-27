import { mkdirSync, symlinkSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { afterEach, test, expect } from 'bun:test'
import { pathValue, anchorRoute, contains } from '../../src/files/index.ts'
import { homesSupport, linkedHomeSupport } from '../support/index.ts'

const { removeFixtures, directory } = homesSupport
const { linkedHome } = linkedHomeSupport

afterEach(removeFixtures)

test('path values relate a physical path to a home spelled through a link', () => {
  const { real, link } = linkedHome()
  const outside = directory('atlas-outside-')
  mkdirSync(join(real, 'work/real-shared'), { recursive: true })
  symlinkSync('real-shared', join(real, 'work/shared'), 'dir')
  symlinkSync(outside, join(real, 'escape'), 'dir')
  const home = pathValue(link)
  expect(home).toEqual({ written: link, resolved: real })
  expect(anchorRoute(home, join(link, 'work/shared'))).toBe('work/shared')
  expect(anchorRoute(home, join(real, 'work/shared'))).toBe('work/shared')
  const alias = join(directory('atlas-alias-'), 'me')
  symlinkSync(real, alias, 'dir')

  // Another link to the home is a different spelling. Like main, Atlas relates it to the home's real path.
  expect(anchorRoute(home, join(alias, '.agents/skills/review-check'))).toBe(
    relative(real, join(alias, '.agents/skills/review-check'))
      .split(sep)
      .join('/'),
  )

  expect(contains(home, pathValue(join(link, 'work/shared')))).toBe(true)
  expect(contains(home, pathValue(join(link, 'escape')))).toBe(false)
  expect(contains(home, pathValue(join(alias, 'work')))).toBe(false)
})

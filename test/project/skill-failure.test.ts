import { expect, test } from 'bun:test'
import { createProject } from '../../src/project/index.ts'
import {
  skippedSkillLines,
  unfinishedSkillLines,
} from '../../src/project/skill-failure.ts'
import { renderLines } from '../../src/output/index.ts'
import { terminalSymbols } from '../../src/terminal/index.ts'
import { GithubRateLimitError } from '../../src/github/index.ts'

const { next } = terminalSymbols()
const project = createProject('/work/app')

test('every skill that failed to load gets its own line', () => {
  const lines = skippedSkillLines(
    project,
    [
      { name: 'council', error: new Error('Missing lock.') },
      { name: 'review', error: new Error('Missing source.') },
    ],
    undefined,
  )

  expect(renderLines(lines)).toBe(
    [
      'Skill "council" did not sync. Missing lock.',
      'Skill "review" did not sync. Missing source.',
      '  Atlas changed no skill in this run.',
      `  ${next} Fix the skill, then run atlas sync.`,
    ].join('\n'),
  )
})

test('a skill failure keeps the reason and next step of an Atlas error', () => {
  const error = new GithubRateLimitError(
    'read skill "council"',
    'The limit resets at 12:00.',
    'Set GITHUB_TOKEN and rerun.',
  )

  const lines = skippedSkillLines(
    project,
    [{ name: 'council', error }],
    undefined,
  )

  expect(renderLines(lines)).toBe(
    [
      'Skill "council" did not sync. Could not read skill "council". The GitHub API rate limit was reached.',
      '  The limit resets at 12:00.',
      `  ${next} Set GITHUB_TOKEN and rerun.`,
      '  Atlas changed no skill in this run.',
      `  ${next} Fix the skill, then run atlas sync.`,
    ].join('\n'),
  )
})

test('a failed remove at a path names the pack and the sync that finishes it', () => {
  const removed = { name: 'core', folder: 'web app', manifest: 'atlas.json' }

  expect(
    renderLines(
      skippedSkillLines(
        project,
        [{ name: 'council', error: new Error('Missing lock.') }],
        removed,
      ),
    ),
  ).toBe(
    [
      'Skill "council" did not sync. Missing lock.',
      '  Atlas changed no skill in this run.',
      '  Atlas saved atlas.json without core and wrote the guidance.',
      "  atlas remove core --path 'web app' now reports that the pack is not selected.",
      `  ${next} Fix the skill, then run atlas sync to finish.`,
    ].join('\n'),
  )

  expect(
    renderLines(
      unfinishedSkillLines(project, new Error('Disk full.'), removed),
    ),
  ).toBe(
    [
      'Disk full.',
      '  Atlas saved atlas.json without core and wrote the guidance.',
      "  atlas remove core --path 'web app' now reports that the pack is not selected.",
      `  ${next} Run atlas sync to finish.`,
    ].join('\n'),
  )
})

// No command on one line can name a home that ends with a line break.
test('a home that no command can name gets the scope advice', () => {
  const context = createProject('/work/app', 'user', '/home/odd\n')

  const lines = skippedSkillLines(
    context,
    [{ name: 'council', error: new Error('Missing lock.') }],
    { name: 'core', folder: undefined, manifest: '~/.atlas/atlas.json' },
  )

  expect(renderLines(lines)).toBe(
    [
      'Skill "council" did not sync. Missing lock.',
      '  Atlas changed no skill in this run.',
      '  Atlas saved ~/.atlas/atlas.json without core and wrote the guidance.',
      `  ${next} Fix the skill, then run atlas sync with the same scope and home options to finish.`,
    ].join('\n'),
  )
})

// On Windows, a removed pack folder and the scope options follow PowerShell
// quoting rules together, instead of mixing POSIX and PowerShell rules.
test('a removed pack folder quotes with the same shell rules as scope options', () => {
  const user = createProject('/work/app', 'user', "C:/Users/it's")
  const removed = { name: 'core', folder: "it's", manifest: 'atlas.json' }

  const winSkipped = renderLines(
    skippedSkillLines(
      user,
      [{ name: 'council', error: new Error('Missing lock.') }],
      removed,
      { platform: 'win32' },
    ),
  )

  expect(winSkipped).toContain(
    "  atlas remove core --path 'it''s' --scope user --home 'C:/Users/it''s' now reports that the pack is not selected.",
  )

  const winUnfinished = renderLines(
    unfinishedSkillLines(user, new Error('Disk full.'), removed, 'win32'),
  )

  expect(winUnfinished).toContain(
    "  atlas remove core --path 'it''s' --scope user --home 'C:/Users/it''s' now reports that the pack is not selected.",
  )

  const posix = renderLines(
    skippedSkillLines(
      createProject('/work/app', 'user', "/work/it's"),
      [{ name: 'council', error: new Error('Missing lock.') }],
      removed,
      { platform: 'linux' },
    ),
  )

  expect(posix).toContain(
    "  atlas remove core --path 'it'\\''s' --scope user --home '/work/it'\\''s' now reports that the pack is not selected.",
  )
})

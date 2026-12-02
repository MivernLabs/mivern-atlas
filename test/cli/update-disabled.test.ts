import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { render } from '@inquirer/testing'
import { updatePicker } from '../../src/cli/pickers/update.ts'
import { commandWord, portablePath } from '../../src/files/index.ts'
import {
  createProject,
  prepareInteractiveUpdate,
} from '../../src/project/index.ts'
import { createStyle, pick } from '../../src/terminal/index.ts'
import { removeFixtures } from '../support/cli.ts'
import { pickerFixture, snapshotPicks } from '../support/cli-picker.ts'
import { commandStderr } from '../support/command-stderr.ts'

afterEach(removeFixtures)

const pack = 'team/review'
const renamed = 'Spacing within functions'
const replacement = 'Spacing within functions and blocks'

function source(root: string, before: string[], after: string[]): void {
  const dir = join(root, 'catalog', 'review')
  mkdirSync(dir, { recursive: true })

  for (const [version, headings] of [
    ['1.0.0', before],
    ['1.1.0', after],
  ] as const)
    writeFileSync(
      join(dir, version + '.md'),
      '# Review\n\n' +
        headings
          .map((heading, i) => `## ${heading}\n\nRule ${i + 1}.\n`)
          .join('\n'),
    )
}

test('previews renamed, removed, ambiguous and shifted root entries before writing', () => {
  const { cwd, run } = pickerFixture()

  source(
    cwd,
    [
      renamed,
      'Legacy cleanup',
      'Examples',
      'Review',
      'Review',
      'Notes',
      'Notes',
      'Kept',
    ],
    [
      replacement,
      'Examples',
      'Examples',
      'Review',
      'Review',
      'Review',
      'Notes',
      'Kept',
      'Late',
      'Late',
    ],
  )

  expect(run('source', 'add', 'team', 'catalog').code).toBe(0)
  expect(run('add', pack + '@1.0.0', 'typescript').code).toBe(0)

  const plain = run('update', pack, 'typescript', '--dry-run').stdout
  const plainRows = plain.trimEnd().split('\n')

  for (const heading of [renamed, 'Legacy cleanup', 'Examples', 'Kept'])
    expect(run('rules', 'disable', pack, heading).code).toBe(0)

  expect(
    run('rules', 'disable', pack, 'review', '--occurrence', '2').code,
  ).toBe(0)

  expect(run('rules', 'disable', pack, 'Notes', '--occurrence', '2').code).toBe(
    0,
  )

  const manifestPath = join(cwd, 'atlas.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  manifest.disabled[pack].push('Retired', { heading: 'Late', occurrence: 2 })
  writeFileSync(manifestPath, JSON.stringify(manifest))

  const before = snapshotPicks(cwd)

  const preview = run('update', pack, 'typescript', '--dry-run')
  expect(preview).toMatchObject({ code: 0, stderr: '' })

  expect(preview.stdout.trimEnd().split('\n')).toEqual([
    ...plainRows.slice(0, 2),
    `    disabled "${renamed}" not in 1.1.0. The closest heading in ${pack}@1.1.0 is "${replacement}".`,
    '    disabled "Legacy cleanup" not in 1.1.0.',
    '    disabled "Examples" matches 2 sections in 1.1.0.',
    '    disabled "Review" (2) may refer to a different section in 1.1.0. The number of sections with that heading changed from 2 to 3.',
    '    disabled "Notes" (2) not in 1.1.0, which has 1 section with that heading.',
    '    disabled "Retired" not in 1.1.0.',
    '    disabled "Late" (2) now matches a section in 1.1.0. The number of sections with that heading changed from 0 to 2.',
    ...plainRows.slice(2),
  ])

  const structured = run('update', pack, 'typescript', '--dry-run', '--json')
  expect(structured).toMatchObject({ code: 0, stderr: '' })

  expect(JSON.parse(structured.stdout)).toEqual([
    {
      name: pack,
      scope: null,
      from: '1.0.0',
      to: '1.1.0',
      bump: 'minor',
      disabled: {
        missing: [
          { heading: renamed, occurrence: null },
          { heading: 'Legacy cleanup', occurrence: null },
          { heading: 'Notes', occurrence: 2 },
          { heading: 'Retired', occurrence: null },
        ],
        ambiguous: [{ heading: 'Examples', occurrence: null }],
        shifted: [
          { heading: 'Review', occurrence: 2 },
          { heading: 'Late', occurrence: 2 },
        ],
      },
    },
    {
      name: 'typescript',
      scope: null,
      from: '1.1.0',
      to: '1.1.0',
      bump: null,
    },
  ])

  expect(snapshotPicks(cwd)).toEqual(before)

  const applied = run('update')
  expect(applied.code).toBe(0)
  expect(applied.stdout).toContain('Updated 1 pack pin')
  const warnings = commandStderr(applied.stderr, ['update'])
  const sync = commandStderr(run('sync').stderr, ['sync'])
  expect(sync).toContain(`atlas rules enable ${pack} '${renamed}'`)
  expect(sync).toContain(`atlas rules enable ${pack} Examples`)
  expect(sync).toContain(`atlas rules enable ${pack} --occurrence 2 Notes`)
  expect(warnings).toContain(sync)
  expect(warnings).toContain('changed from 2 to 3')
  expect(warnings).toContain(`atlas rules enable ${pack} --occurrence 2 Review`)

  expect(warnings).toContain(
    'Disabled section "Late" (2) now matches a section',
  )

  expect(warnings).toContain(`atlas rules enable ${pack} --occurrence 2 Late`)
  expect(run('update', '--dry-run', '--json').stdout).not.toContain('disabled')
  const guidance = readFileSync(join(cwd, 'AGENTS.md'), 'utf8')
  expect(guidance).toContain('## ' + replacement)
  expect(guidance).not.toContain('## Kept')
})

test('uses the scoped toggle list and shows its note on the active picker row', async () => {
  const { cwd, run } = pickerFixture()
  mkdirSync(join(cwd, 'apps', 'web'), { recursive: true })
  source(cwd, [renamed], [replacement])

  const path = ['--path', 'apps/web']
  expect(run('source', 'add', 'team', 'catalog').code).toBe(0)
  expect(run('add', pack + '@1.0.0').code).toBe(0)
  expect(run('add', pack + '@1.0.0', ...path).code).toBe(0)
  expect(run('rules', 'disable', pack, renamed, ...path).code).toBe(0)

  const preview = run('update', '--dry-run', '--json')

  const [root, scope] = JSON.parse(preview.stdout).filter(
    (row: { name: string }) => row.name === pack,
  )

  expect(root).not.toHaveProperty('disabled')

  expect(scope).toMatchObject({
    scope: 'apps/web',
    disabled: { missing: [{ heading: renamed, occurrence: null }] },
  })

  const session = await prepareInteractiveUpdate(createProject(cwd), {
    folder: 'apps/web',
  })

  const prompt = await render(
    pick<(typeof session.updates)[number]>,
    updatePicker(
      'Choose pack pins',
      session.updates,
      createStyle({}, {}),
      'project',
    ),
  )

  expect(prompt.getScreen()).toMatch(/◉ team\/review +1\.0\.0 → 1\.1\.0 +minor/)
  expect(prompt.getScreen()).toContain(`disabled "${renamed}" not in 1.1.0.`)
  prompt.events.keypress('enter')
  const chosen = await prompt.answer
  expect(chosen).toHaveLength(1)

  const report = await session.apply(new Set(chosen), undefined)

  expect(report?.lines).toContainEqual(
    expect.objectContaining({
      tone: 'warning',
      parts: expect.arrayContaining([
        expect.objectContaining({
          text: `atlas rules enable ${pack} --path=apps/web '${renamed}'`,
        }),
      ]),
    }),
  )

  const manifest = JSON.parse(readFileSync(join(cwd, 'atlas.json'), 'utf8'))
  expect(manifest.packs[pack].version).toBe('1.0.0')
  expect(manifest.scopes['apps/web'].packs[pack].version).toBe('1.1.0')
})

test('previews and warns for a personal profile with the same fix as sync', () => {
  const { home, run } = pickerFixture({ initialize: false })
  const profile = ['--scope', 'user', '--home', home]
  source(home, ['Old guide'], ['New checklist'])

  expect(run('init', ...profile).code).toBe(0)

  expect(
    run('source', 'add', 'team', join(home, 'catalog'), ...profile).code,
  ).toBe(0)

  expect(run('add', pack + '@1.0.0', ...profile).code).toBe(0)
  expect(run('rules', 'disable', pack, 'Old guide', ...profile).code).toBe(0)

  const preview = run('update', '--dry-run', '--json', ...profile)
  expect(preview).toMatchObject({ code: 0, stderr: '' })

  expect(JSON.parse(preview.stdout)).toMatchObject([
    {
      scope: null,
      disabled: { missing: [{ heading: 'Old guide', occurrence: null }] },
    },
  ])

  const applied = run('update', ...profile)
  expect(applied.code).toBe(0)
  const warnings = commandStderr(applied.stderr, ['update'])
  expect(warnings).toBe(commandStderr(run('sync', ...profile).stderr, ['sync']))

  expect(warnings).toContain(
    `atlas rules enable ${pack} --scope user --home=${commandWord(portablePath(home))} 'Old guide'`,
  )
})

import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { terminalSymbols } from '../../src/terminal/index.ts'
import { fixture, removeFixtures, run } from '../support/cli.ts'

afterEach(removeFixtures)

const root = process.getuid?.() === 0

test('removal refusals keep the text main printed, without a footer', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)

  const unselected = run(cwd, 'remove', 'zod')
  expect(unselected.code).toBe(1)

  expect(unselected.stderr).toBe(
    `${terminalSymbols().fail} Pack "zod" is not selected.\n`,
  )

  const scoped = run(cwd, 'remove', 'core', '--path', 'nope')
  expect(scoped.code).toBe(1)

  expect(scoped.stderr).toBe(
    `${terminalSymbols().fail} Pack "core" is not selected from nope.\n`,
  )
})

test('doctor names a pin that this build does not bundle', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  const manifest = join(cwd, 'atlas.json')
  const pinned = JSON.parse(readFileSync(manifest, 'utf8'))
  pinned.packs['missing-pack'] = '1.0.0'
  writeFileSync(manifest, `${JSON.stringify(pinned, null, 2)}\n`)

  const doctor = run(cwd, 'doctor', '--json')
  expect(doctor.code).toBe(1)

  // main (a8d0ecb) prints these bytes for the same manifest.
  const expected = [
    {
      ok: false,
      file: 'atlas.json',
      message:
        'Pack missing-pack@1.0.0 is unavailable in this Atlas build. Use a build that includes the pin.',
      level: 'fail',
    },
    {
      ok: true,
      file: 'CLAUDE.md',
      message: 'Imports root AGENTS.md.',
      level: 'ok',
    },
  ]

  expect(doctor.stdout).toBe(`${JSON.stringify(expected, null, 2)}\n`)
})

test.skipIf(root || process.platform === 'win32')(
  'a catalog Atlas cannot list still names the missing pack directory',
  () => {
    const cwd = fixture()
    mkdirSync(join(cwd, 'catalog/review'), { recursive: true })
    expect(run(cwd, 'init').code).toBe(0)
    expect(run(cwd, 'source', 'add', 'team', 'catalog').code).toBe(0)

    // Search permission alone opens a folder by name but cannot list it.
    chmodSync(join(cwd, 'catalog'), 0o100)

    try {
      const result = run(cwd, 'add', 'team/reveiw')
      expect(result.code).toBe(1)

      expect(result.stderr).toBe(
        [
          `${terminalSymbols().fail} Cannot find a directory for local pack "team/reveiw".`,
          `  ${terminalSymbols().next} Check sources.team ("catalog") in atlas.json and ensure it contains a "reveiw" directory.`,
          '',
        ].join('\n'),
      )
    } finally {
      chmodSync(join(cwd, 'catalog'), 0o755)
    }
  },
)

test('the edited-section refusal says when sync replaces the section', () => {
  const cwd = fixture()
  expect(run(cwd, 'init').code).toBe(0)
  const agents = join(cwd, 'AGENTS.md')

  writeFileSync(
    agents,
    readFileSync(agents, 'utf8').replace(
      '<!-- atlas:end -->',
      'Edited guidance.\n<!-- atlas:end -->',
    ),
  )

  const sync = run(cwd, 'sync')
  expect(sync.code).toBe(1)

  expect(sync.stderr).toContain(
    'Move those edits into .atlas/rules/*.md, then run atlas sync. Sync replaces the section once the rules render the same text.',
  )
})

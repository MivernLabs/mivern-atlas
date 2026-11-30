import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { createProject } from '../../src/project/index.ts'
import { enableCommand } from '../../src/project/toggles/fix.ts'
import { childEnvironment } from '../support/child-environment.ts'
import { fixture, put, removeFixtures, run } from '../support/scopes.ts'

afterEach(removeFixtures)

test.skipIf(process.platform === 'win32')(
  'the fix command round-trips through sh and the real argument parser',
  () => {
    const cwd = fixture()
    const parser = join(import.meta.dir, '../../src/cli/arguments.ts')

    const script = `import { readArguments, validateArguments } from ${JSON.stringify(parser)}
const invocation = validateArguments(readArguments())
console.log(JSON.stringify(invocation && {
  positionals: invocation.positionals,
  scope: invocation.scope,
  path: invocation.values.path,
  home: invocation.values.home,
  occurrence: invocation.values.occurrence,
}))`

    put(cwd, 'parse.ts', script)
    const heading = "-Old 'heading' \\ $HOME ! \`echo no\`\t\u0085"

    for (const [scope, folder, home] of [
      ['project', '-dir with space\u0085', undefined],
      ['user', undefined, "-home with 'quote'"],
    ] as const) {
      const command = enableCommand(createProject(cwd, scope, home), {
        pack: 'team/review',
        folder,
        entry: { heading, occurrence: 2 },
      })

      expect(command).toBeDefined()
      expect(command).not.toMatch(/[\u0000-\u001f\u0085]/)

      const parsed = Bun.spawnSync(
        ['sh', '-c', `atlas() { "$ATLAS_BUN" ./parse.ts "$@"; }; ${command}`],
        { cwd, env: childEnvironment({ ATLAS_BUN: process.execPath }) },
      )

      expect(parsed.stderr.toString()).toBe('')
      expect(parsed.exitCode).toBe(0)

      expect(JSON.parse(parsed.stdout.toString())).toEqual({
        positionals: ['rules', 'enable', 'team/review', heading],
        scope,
        ...(folder === undefined ? {} : { path: folder }),
        ...(home === undefined ? {} : { home }),
        occurrence: '2',
      })
    }
  },
)

test('escapes U+0085 in the sync warning and doctor path column', () => {
  const cwd = fixture()
  const folder = 'apps/web\u0085client'
  put(cwd, folder + '/sentinel', '')

  put(
    cwd,
    'atlas.json',
    JSON.stringify({
      schema: 2,
      packs: {},
      scopes: {
        [folder]: { packs: { core: '1.2.0' }, disabled: { core: ['Gone'] } },
      },
    }),
  )

  const synced = run(cwd, 'sync')
  const doctor = run(cwd, 'doctor')

  expect(synced.code).toBe(0)
  expect(synced.stderr).toContain('apps/web\\u0085client: Disabled section')
  expect(synced.stderr).not.toContain('\u0085')
  expect(doctor.code).toBe(0)
  expect(doctor.stdout).toContain('apps/web\\u0085client')
  expect(doctor.stdout).not.toContain('\u0085')
})

test('names the overridden profile in the manual fix for a NUL entry', () => {
  const home = fixture()

  put(
    home,
    '.atlas/atlas.json',
    JSON.stringify({
      schema: 2,
      hosts: ['codex'],
      packs: { core: '1.2.0' },
      disabled: { core: ['Not\u0000printable'] },
    }),
  )

  const result = run(fixture(), 'sync', '--scope', 'user', '--home', home)

  expect(result.code).toBe(0)

  expect(result.stderr).toContain(
    'Remove the unprintable entry from ' +
      home.replaceAll('\\', '/') +
      '/.atlas/atlas.json.',
  )
})

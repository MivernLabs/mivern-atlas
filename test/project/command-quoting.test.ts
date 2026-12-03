import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { createProject, doctorProject } from '../../src/project/index.ts'
import { checkRemovedScopes } from '../../src/project/doctor/scopes.ts'
import { packSourceWarnings } from '../../src/project/direct-pack-request.ts'
import { skippedSkillLines } from '../../src/project/skill-failure.ts'
import { updateTargets } from '../../src/project/update-targets.ts'
import { AtlasError } from '../../src/errors/index.ts'
import { renderLines } from '../../src/output/index.ts'
import {
  childEnvironment,
  homesSupport,
  skillsSupport,
} from '../support/index.ts'

const { test } = homesSupport
const { cli, fixture, run } = skillsSupport

// Scope folders in updateTargets and packSourceWarnings quote with PowerShell
// rules on Windows and POSIX rules elsewhere, matching scopeFlags.
test('updateTargets quotes scope paths for the target shell', () => {
  const cwd = fixture()
  const folder = "it's"
  mkdirSync(join(cwd, folder))
  const context = createProject(cwd)

  const manifest = {
    schema: 1 as const,
    packs: {},
    scopes: { [folder]: { packs: { core: '1.0.0' } } },
  }

  let winError: unknown

  try {
    updateTargets(context, manifest, {
      names: ['react'],
      folder,
      label: 'atlas.json',
      lock: undefined,
      platform: 'win32',
    })
  } catch (error) {
    winError = error
  }

  expect(winError).toBeInstanceOf(AtlasError)
  const winNext = renderLines((winError as AtlasError).next)
  expect(winNext).toContain("Run atlas add react --path 'it''s' to select it.")

  expect(winNext).toContain(
    "Run atlas update --dry-run --path 'it''s' to list pins.",
  )

  let posixError: unknown

  try {
    updateTargets(context, manifest, {
      names: ['react'],
      folder,
      label: 'atlas.json',
      lock: undefined,
      platform: 'linux',
    })
  } catch (error) {
    posixError = error
  }

  expect(posixError).toBeInstanceOf(AtlasError)
  const posixNext = renderLines((posixError as AtlasError).next)

  expect(posixNext).toContain(
    "Run atlas add react --path 'it'\\''s' to select it.",
  )
})

test('packSourceWarnings quotes scope paths with the same shell rules as scopeFlags', () => {
  const cwd = fixture()
  const folder = "it's"
  const twin = 'local-518e08c8dd1a'

  const duplicateManifest = {
    schema: 1 as const,
    sources: {
      [twin]: './packs',
      team: './packs',
    },
    packs: {},
    scopes: {
      [folder]: {
        packs: {
          [`${twin}/good`]: { version: '1.0.0', sha256: 'a'.repeat(64) },
          'team/good': { version: '1.0.0', sha256: 'a'.repeat(64) },
        },
      },
    },
  }

  const userWin = createProject(cwd, 'user', "C:/Users/it's")

  const winWarning = renderLines(
    packSourceWarnings(
      userWin,
      duplicateManifest,
      new Set(['team/good']),
      'win32',
    ),
  )

  expect(winWarning).toContain(
    `Run atlas remove ${twin}/good --path 'it''s' --scope user --home 'C:/Users/it''s' to keep only the new source.`,
  )

  const userPosix = createProject(cwd, 'user', "/work/it's")

  const posixWarning = renderLines(
    packSourceWarnings(
      userPosix,
      duplicateManifest,
      new Set(['team/good']),
      'linux',
    ),
  )

  expect(posixWarning).toContain(
    `Run atlas remove ${twin}/good --path 'it'\\''s' --scope user --home '/work/it'\\''s' to keep only the new source.`,
  )
})

test.each([
  ['win32', 'with\ttab', 'holds a control character'],
  ['linux', 'with\n', 'ends in a line break'],
] as const)(
  'duplicate source and removed scope warnings explain unprintable paths on %s',
  async (platform, value, reason) => {
    const home = fixture()

    const context = {
      ...createProject(home, 'user', home),
      homeOverride: value,
    }

    const previous = 'local-aaaaaaaaaaaa'
    const next = 'local-bbbbbbbbbbbb'
    const pin = { version: '1.0.0', sha256: 'a'.repeat(64) }

    const manifest = {
      schema: 2 as const,
      hosts: ['codex' as const],
      sources: { [previous]: './packs', [next]: './packs' },
      packs: { [`${previous}/good`]: pin, [`${next}/good`]: pin },
    }

    mkdirSync(join(home, 'packs'))
    mkdirSync(join(home, '.atlas'), { recursive: true })
    writeFileSync(context.manifest, JSON.stringify(manifest))

    const why = `Atlas prints no command for a path that ${reason}.`

    const warnings = packSourceWarnings(
      context,
      manifest,
      new Set([`${next}/good`]),
      platform,
    )

    expect(renderLines(warnings)).toContain(
      `Remove ${previous}/good to keep only the new source. ${why}`,
    )

    const diagnostics = await doctorProject(context, platform)

    expect(renderLines(diagnostics.map(({ message }) => message))).toContain(
      `Remove ${previous}/good to keep one. ${why}`,
    )

    const removed = checkRemovedScopes(
      [{ folder: value, file: `${value}/AGENTS.md` }],
      [],
      platform,
    )

    expect(renderLines(removed.map(({ message }) => message))).toBe(
      `Managed guidance remains for scope "${value}", which atlas.json no longer selects. ${why}`,
    )
  },
)

// A scope folder that starts with "-" follows --path= in the same word so the
// option parser does not read it as an option.
test('scope paths starting with a dash use --path= in printed commands', () => {
  const cwd = fixture()
  const folder = '-web'
  mkdirSync(join(cwd, folder))
  const context = createProject(cwd)

  const manifest = {
    schema: 1 as const,
    packs: {},
    scopes: { [folder]: { packs: { core: '1.0.0' } } },
  }

  let thrown: unknown

  try {
    updateTargets(context, manifest, {
      names: ['react'],
      folder,
      label: 'atlas.json',
      lock: undefined,
      platform: 'win32',
    })
  } catch (error) {
    thrown = error
  }

  expect(thrown).toBeInstanceOf(AtlasError)
  const next = renderLines((thrown as AtlasError).next)
  expect(next).toContain('Run atlas add react --path=-web to select it.')
  expect(next).toContain('Run atlas update --dry-run --path=-web to list pins.')

  const skipped = renderLines(
    skippedSkillLines(
      context,
      [{ name: 'council', error: new Error('Missing lock.') }],
      { name: 'core', folder: '-web app', manifest: 'atlas.json' },
      { platform: 'win32' },
    ),
  )

  expect(skipped).toContain(
    "  atlas remove core --path='-web app' now reports that the pack is not selected.",
  )

  const twin = 'local-518e08c8dd1a'

  const warning = renderLines(
    packSourceWarnings(
      context,
      {
        schema: 1,
        sources: { [twin]: './packs', team: './packs' },
        packs: {},
        scopes: {
          [folder]: {
            packs: {
              [`${twin}/good`]: { version: '1.0.0', sha256: 'a'.repeat(64) },
              'team/good': { version: '1.0.0', sha256: 'a'.repeat(64) },
            },
          },
        },
      },
      new Set(['team/good']),
      'linux',
    ),
  )

  expect(warning).toContain(
    `Run atlas remove ${twin}/good --path=-web to keep only the new source.`,
  )
})

// Pasting the printed --path=-web step runs without an option parser error.
test.skipIf(process.platform === 'win32')(
  'pasting a printed --path=-web step succeeds in a shell',
  () => {
    const cwd = fixture()
    mkdirSync(join(cwd, '-web'))
    expect(run(cwd, 'init').code).toBe(0)
    expect(run(cwd, 'add', 'core', '--path=-web').code).toBe(0)

    const unselected = run(cwd, 'update', 'react', '--path=-web')
    expect(unselected.code).toBe(1)

    const step = /Run (atlas update --dry-run [^\n]*?) to list pins\./.exec(
      unselected.stderr,
    )?.[1]

    expect(step).toBe('atlas update --dry-run --path=-web')

    const atlas = `atlas() { ${JSON.stringify(process.execPath)} ${JSON.stringify(cli)} "$@"; }`

    const pasted = Bun.spawnSync(['/bin/sh', '-c', `${atlas}; ${step}`], {
      cwd,
      env: childEnvironment({ PATH: '' }),
    })

    expect(pasted.exitCode).toBe(0)
  },
)

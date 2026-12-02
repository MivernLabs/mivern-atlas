import { join } from 'node:path'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { expect } from 'bun:test'
import {
  createProject,
  scopeRemoveCommand,
} from '../../../src/project/context.ts'
import { scopeDirectory } from '../../../src/project/scopes/scopes.ts'
import { AtlasError } from '../../../src/errors/index.ts'
import { renderLines } from '../../../src/output/index.ts'
import {
  childEnvironment,
  homesSupport,
  skillsSupport,
} from '../../support/index.ts'

const { test } = homesSupport
const { cli, fixture, run } = skillsSupport

// atlas scope remove uses an option terminator for a folder starting with "-"
// so the parser reads it as a folder name, and quotes '--' for PowerShell.
test('scopeRemoveCommand quotes folders and guards leading dashes', () => {
  expect(scopeRemoveCommand('-web', 'linux')).toBe('atlas scope remove -- -web')

  expect(scopeRemoveCommand('-web', 'win32')).toBe(
    "atlas scope remove '--' -web",
  )

  expect(scopeRemoveCommand("it's", 'win32')).toBe("atlas scope remove 'it''s'")

  expect(scopeRemoveCommand("-it's", 'win32')).toBe(
    "atlas scope remove '--' '-it''s'",
  )
})

// Windows does not allow these names on disk. Use a POSIX temp directory
// and select each shell explicitly to exercise the missing-directory advice.
test.skipIf(process.platform === 'win32')(
  'the missing scope step explains which character the shell cannot print',
  () => {
    const context = createProject(fixture())

    const cases = [
      ['apps/with\ttab', 'win32', 'holds a control character'],
      ['apps/with\n', 'linux', 'ends in a line break'],
    ] as const

    for (const [folder, platform, reason] of cases) {
      try {
        scopeDirectory(context, folder, [], platform)
        throw new Error('Expected a missing scope')
      } catch (error) {
        if (!(error instanceof AtlasError)) throw error

        expect(error.code).toBe('missing-scope-directory')

        expect(renderLines(error.next)).toContain(
          `Create it. Atlas prints no command for a path that ${reason}.`,
        )
      }
    }
  },
)

// Both sync's missing-directory error and doctor's leftover-scope check print
// atlas scope remove -- -web, and pasting each command succeeds.
test.skipIf(process.platform === 'win32')(
  'pasting atlas scope remove -- -web clears missing and removed scopes',
  () => {
    const cwd = fixture()
    const folder = join(cwd, '-web')
    mkdirSync(folder)
    expect(run(cwd, 'init').code).toBe(0)
    expect(run(cwd, 'add', 'core', '--path=-web').code).toBe(0)

    const atlas = `atlas() { ${JSON.stringify(process.execPath)} ${JSON.stringify(cli)} "$@"; }`

    const paste = (command: string) => {
      const result = Bun.spawnSync(['/bin/sh', '-c', `${atlas}; ${command}`], {
        cwd,
        env: childEnvironment({ PATH: '' }),
      })

      expect(result.exitCode).toBe(0)
    }

    rmSync(folder, { recursive: true })
    const missing = run(cwd, 'sync')
    expect(missing.code).toBe(1)

    const missingStep = /Create it or run (atlas scope remove [^\n]*)\./.exec(
      missing.stderr,
    )?.[1]

    expect(missingStep).toBe('atlas scope remove -- -web')
    paste(missingStep!)

    expect(
      JSON.parse(readFileSync(join(cwd, 'atlas.json'), 'utf8')).scopes,
    ).toBeUndefined()

    mkdirSync(folder)
    expect(run(cwd, 'add', 'core', '--path=-web').code).toBe(0)
    const manifest = JSON.parse(readFileSync(join(cwd, 'atlas.json'), 'utf8'))
    delete manifest.scopes
    writeFileSync(join(cwd, 'atlas.json'), JSON.stringify(manifest, null, 2))

    const doctor = run(cwd, 'doctor')
    expect(doctor.code).toBe(1)

    const doctorStep = /Run (atlas scope remove [^\n]*?) to delete it\./.exec(
      doctor.stdout,
    )?.[1]

    expect(doctorStep).toBe('atlas scope remove -- -web')
    paste(doctorStep!)
    expect(existsSync(join(folder, 'AGENTS.md'))).toBe(false)
  },
)

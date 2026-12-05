import { existsSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { cliSupport } from '../support/index.ts'
import { put, setup } from './import-fixture.ts'

afterEach(cliSupport.removeFixtures)

test.each([
  ['CODEX_HOME', 'codex', 'AGENTS.override.md'],
  ['COPILOT_HOME', 'copilot', 'copilot-instructions.md'],
] as const)(
  'imports %s from the resolved spelling of a linked home',
  (variable, host, file) => {
    const realHome = cliSupport.fixture()
    const hostHome = join(realHome, 'custom-' + host)
    const { cwd, run } = setup({ [variable]: hostHome })
    const linkedHome = join(cwd, 'linked-home')
    put(hostHome, file, 'Use migration fixtures.\n')

    symlinkSync(
      realHome,
      linkedHome,
      process.platform === 'win32' ? 'junction' : 'dir',
    )

    const result = run(
      '--scope',
      'user',
      '--home',
      linkedHome,
      '--dry-run',
      '--json',
    )

    if (result.code !== 0) throw new Error(result.stderr)

    expect(JSON.parse(result.stdout)).toEqual({
      dryRun: true,
      files: [
        {
          source: join(hostHome, file).replaceAll('\\', '/'),
          destination: `~/.atlas/rules/imported-${host}.md`,
          lines: [{ start: 1, end: 1 }],
        },
      ],
      warnings: [],
    })

    expect(existsSync(join(realHome, '.atlas'))).toBe(false)
  },
)

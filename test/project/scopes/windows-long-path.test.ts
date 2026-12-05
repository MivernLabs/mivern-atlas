import { expect, test } from 'bun:test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, toNamespacedPath } from 'node:path'
import { githubFixtureEnvironment } from '../../support/child-environment.ts'
import { cli } from '../../support/scopes.ts'
import { homesSupport } from '../../support/index.ts'

test.skipIf(process.platform !== 'win32')(
  'sync creates and updates guidance beyond MAX_PATH',
  () => {
    const cwd = homesSupport.directory('atlas-project-')
    const home = homesSupport.directory('atlas-home-')
    const scope = ['a'.repeat(96), 'b'.repeat(96), 'c'.repeat(96)].join('/')
    const target = join(cwd, scope, 'AGENTS.md')
    expect(target.length).toBeGreaterThan(260)
    mkdirSync(toNamespacedPath(join(cwd, scope)), { recursive: true })

    writeFileSync(
      join(cwd, 'atlas.json'),
      JSON.stringify({
        schema: 1,
        packs: {},
        scopes: { [scope]: { packs: {} } },
      }),
    )

    const sync = () => {
      const result = Bun.spawnSync(
        [process.execPath, cli, 'sync', '--offline', '--no-input'],
        { cwd, env: githubFixtureEnvironment(home) },
      )

      expect(result.stderr.toString()).not.toContain('\\\\?\\')
      expect(result.exitCode, result.stderr.toString()).toBe(0)
    }

    try {
      sync()
      expect(readFileSync(toNamespacedPath(target), 'utf8')).toContain(
        '<!-- atlas:begin',
      )

      const rules = toNamespacedPath(join(cwd, '.atlas/scopes', scope))
      mkdirSync(rules, { recursive: true })
      writeFileSync(join(rules, 'local.md'), 'Long scope rules.\n')
      sync()
      expect(readFileSync(toNamespacedPath(target), 'utf8')).toContain(
        'Long scope rules.',
      )
    } finally {
      homesSupport.removeFixtures()
    }
  },
)

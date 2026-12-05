import {
  chmodSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join, toNamespacedPath } from 'node:path'
import { expect } from 'bun:test'
import { replaceFile } from '../../../src/files/index.ts'
import { githubFixtureEnvironment } from '../../support/child-environment.ts'
import { cli } from '../../support/scopes.ts'
import { homesSupport } from '../../support/index.ts'

const { test, directory } = homesSupport

test.skipIf(process.platform !== 'win32')(
  'sync creates and updates guidance beyond MAX_PATH',
  () => {
    const cwd = directory('atlas-project-')
    const home = directory('atlas-home-')
    const scope = ['a'.repeat(96), 'b'.repeat(96), 'c'.repeat(96)].join('/')
    const target = join(cwd, scope, 'AGENTS.md')
    expect(target.length).toBeGreaterThan(260)
    mkdirSync(toNamespacedPath(join(cwd, scope)), { recursive: true })
    mkdirSync(join(cwd, '.atlas'))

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

      expect(result.stdout.toString()).not.toContain('\\\\?\\')
      expect(result.stderr.toString()).not.toContain('\\\\?\\')
      expect(result.exitCode, result.stderr.toString()).toBe(0)
    }

    sync()

    expect(readFileSync(toNamespacedPath(target), 'utf8')).toContain(
      '<!-- atlas:begin',
    )

    chmodSync(toNamespacedPath(target), 0o444)

    const rules = toNamespacedPath(join(cwd, '.atlas/scopes', scope))
    mkdirSync(rules, { recursive: true })
    writeFileSync(join(rules, 'local.md'), 'Long scope rules.\n')
    sync()

    expect(readFileSync(toNamespacedPath(target), 'utf8')).toContain(
      'Long scope rules.',
    )

    expect(statSync(target).mode & 0o200).toBe(0)

    const nested = join(cwd, scope, '.claude', 'CLAUDE.md')
    expect(nested.length).toBeGreaterThan(260)
    replaceFile(nested, '@../AGENTS.md\n')
    expect(readFileSync(nested, 'utf8')).toBe('@../AGENTS.md\n')
  },
)

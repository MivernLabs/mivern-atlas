import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { cliSupport } from '../support/index.ts'

const { cli, fixture, removeFixtures } = cliSupport

afterEach(removeFixtures)

test('hosts writes its warning before JSON when both streams share a pipe', () => {
  const cwd = fixture()
  mkdirSync(join(cwd, '.atlas'))
  writeFileSync(join(cwd, '.atlas', 'atlas.json'), '{')

  const env = {
    ...process.env,
    HOME: cwd,
    USERPROFILE: cwd,
    FORCE_COLOR: '1',
    NO_COLOR: '',
    ATLAS_TEST_BUN: process.execPath,
    ATLAS_TEST_CLI: cli,
  }

  const separate = Bun.spawnSync(
    [process.execPath, cli, 'hosts', '--scope', 'user', '--json'],
    {
      cwd,
      env,
    },
  )

  const command =
    process.platform === 'win32'
      ? '"%ATLAS_TEST_BUN%" "%ATLAS_TEST_CLI%" hosts --scope user --json 2>&1'
      : 'exec "$ATLAS_TEST_BUN" "$ATLAS_TEST_CLI" hosts --scope user --json 2>&1'

  const combined = spawnSync(command, { cwd, env, shell: true })

  // Main writes the warning to stderr before the JSON to stdout.
  expect(separate.exitCode).toBe(0)
  expect(separate.stderr.toString()).toContain('Listing detected hosts')
  expect(JSON.parse(separate.stdout.toString())).not.toHaveLength(0)
  expect(combined.status).toBe(0)
  expect(combined.stderr.toString()).toBe('')

  expect(combined.stdout).toEqual(
    Buffer.concat([separate.stderr, separate.stdout]),
  )
})

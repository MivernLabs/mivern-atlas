import os, { homedir } from 'node:os'
import { expect, test } from 'bun:test'
import { childEnvironment } from './child-environment.ts'

test('isolates the test process and child home lookups', () => {
  const home = process.env.HOME
  expect(home).toContain('atlas-test-home-')
  expect(process.env.USERPROFILE).toBe(home!)
  expect(homedir()).toBe(home!)
  expect(os.homedir()).toBe(home!)

  const child = Bun.spawnSync(
    [
      process.execPath,
      '-e',
      'process.stdout.write(require("node:os").homedir())',
    ],
    { env: childEnvironment({}) },
  )

  expect(child.exitCode).toBe(0)
  expect(child.stdout.toString()).toBe(home!)
})

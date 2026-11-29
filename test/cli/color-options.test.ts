import { afterEach, expect, test } from 'bun:test'
import { cliSupport } from '../support/index.ts'

const { cli, fixture, removeFixtures } = cliSupport

afterEach(removeFixtures)

test('global color flags and environment variables preserve command text', () => {
  const cwd = fixture()

  function help(
    args: string[],
    colors: { NO_COLOR?: string; FORCE_COLOR?: string } = {},
  ) {
    const env = { ...process.env }
    delete env.NO_COLOR
    delete env.FORCE_COLOR

    const result = Bun.spawnSync([process.execPath, cli, ...args], {
      cwd,
      env: { ...env, ...colors },
    })

    expect(result.exitCode).toBe(0)
    expect(result.stderr.toString()).toBe('')

    return result.stdout.toString()
  }

  const plain = help(['--help'])
  expect(plain).toContain('--color')
  expect(plain).toContain('--no-color')
  expect(plain).not.toContain('\x1b[')

  const forced = help(['--help'], { FORCE_COLOR: '1' })
  expect(forced).toContain('\x1b[')
  expect(Bun.stripANSI(forced)).toBe(plain)
  expect(help(['--color', '--help'], { FORCE_COLOR: '0' })).toBe(forced)
  expect(help(['--help', '--no-color'], { FORCE_COLOR: '1' })).toBe(plain)
  expect(help(['--help', '--no-color', '--color'])).toBe(plain)
  expect(help(['--help'], { NO_COLOR: '1', FORCE_COLOR: '1' })).toBe(plain)
  expect(help(['--color', '--help'], { NO_COLOR: '1' })).toBe(plain)

  const contextual = help(['doctor', '--help'])
  expect(help(['--color', 'doctor', '--help'])).toContain('\x1b[')
  expect(Bun.stripANSI(help(['doctor', '--help', '--color']))).toBe(contextual)

  expect(help(['doctor', '--no-color', '--help'], { FORCE_COLOR: '1' })).toBe(
    contextual,
  )
})

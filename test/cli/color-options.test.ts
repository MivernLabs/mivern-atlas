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

test('color flags apply before strict parsing reports an unknown option', () => {
  const cwd = fixture()

  function invalid(args: string[], force: string) {
    const result = Bun.spawnSync([process.execPath, cli, ...args], {
      cwd,
      env: { ...process.env, NO_COLOR: '', FORCE_COLOR: force },
    })

    expect(result.exitCode).toBe(2)
    expect(result.stdout.toString()).toBe('')
    expect(result.stderr.toString()).toContain('--bogus')

    return result.stderr.toString()
  }

  const plain = invalid(['--no-color', '--bogus'], '1')
  const styled = invalid(['--color', '--bogus'], '0')

  expect(styled).toContain('\x1b[31m')
  expect(plain).not.toContain('\x1b[')
  expect(Bun.stripANSI(styled)).toBe(plain)
  expect(invalid(['--bogus', '--', '--color'], '0')).toBe(plain)
})

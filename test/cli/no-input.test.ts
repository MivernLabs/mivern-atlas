import { afterEach, expect, test } from 'bun:test'
import { cliSupport } from '../support/index.ts'

const { fixture, run, removeFixtures } = cliSupport

afterEach(removeFixtures)

test('accepts --no-input globally with the same command output', () => {
  const cwd = fixture()
  const hosts = run(cwd, 'hosts', '--json')

  expect(hosts.code).toBe(0)
  expect(run(cwd, '--no-input', 'hosts', '--json')).toEqual(hosts)
  expect(run(cwd, 'hosts', '--no-input', '--json')).toEqual(hosts)
  expect(run(cwd, '--no-input', '--help').stdout).toContain('--no-input')

  expect(run(cwd, 'scope', 'list', '--no-input', '--help').stdout).toContain(
    '--no-input',
  )
})

test('rejects values for --no-input', () => {
  const result = run(fixture(), 'hosts', '--no-input=false')
  expect(result.code).toBe(2)
  expect(result.stderr).toContain('Option --no-input takes no value.')
})

test('shows bare help with --no-input alone', () => {
  const cwd = fixture()
  const result = run(cwd, '--no-input')
  expect(result.code).toBe(0)
  expect(result.stdout).toContain('atlas <command> [options]')
  expect(result).toEqual(run(cwd))
})

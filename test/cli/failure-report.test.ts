import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { version } from '../../package.json'
import { errorMessage, isUnexpectedError } from '../../src/errors/index.ts'
import { terminalSymbols } from '../../src/terminal/index.ts'
import { cli, fixture, removeFixtures } from '../support/cli.ts'

afterEach(removeFixtures)

const footer = [
  `  Atlas ${version}`,
  `  ${terminalSymbols().next} Report this error at https://github.com/MivernLabs/mivern-atlas/issues/new.`,
  '  [unexpected]',
]

// Runs atlas update with process.cwd replaced by `thrower`, so the command
// fails with exactly that value.
function failWith(thrower: string, debug = false) {
  const cwd = fixture()
  const preload = join(cwd, 'throw.ts')

  writeFileSync(preload, `process.cwd = () => { throw ${thrower} }`)

  const result = Bun.spawnSync(
    [process.execPath, '--preload', preload, cli, 'update'],
    {
      cwd,
      env: { ...process.env, NO_COLOR: '1', ATLAS_DEBUG: debug ? '1' : '' },
    },
  )

  return { code: result.exitCode, stderr: result.stderr.toString() }
}

test.each([
  ['a plain Error', new Error('Pack "zod" is not selected.'), false],
  ['a TypeError', new TypeError('x is undefined'), true],
  ['a RangeError', new RangeError('Invalid array length'), true],
  ['a SyntaxError', new SyntaxError('Unexpected token'), true],
  ['an AggregateError', new AggregateError([]), true],
  [
    'an errno error',
    Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }),
    true,
  ],
  ['a string', 'stopped', true],
  ['an object without a prototype', Object.create(null), true],
])('classifies %s', (_, error, unexpected) => {
  expect(isUnexpectedError(error)).toBe(unexpected)
})

test('describes an error that cannot be turned into text', () => {
  const throwing = new Error('hidden')

  Object.defineProperty(throwing, 'message', {
    get() {
      throw new Error('getter failed')
    },
  })

  expect(errorMessage(Object.create(null))).toBe(
    'Atlas stopped on an error it cannot print.',
  )

  expect(errorMessage(throwing)).toBe(
    'Atlas stopped on an error it cannot print.',
  )

  expect(errorMessage(new TypeError())).toBe('TypeError')
  expect(errorMessage(new AggregateError([]))).toBe('AggregateError')
  expect(errorMessage('')).toBe('Atlas stopped on an error with no message.')
})

test('treats an error whose code or cause cannot be read as unexpected', () => {
  const broken = new Error('broken')

  for (const property of ['code', 'cause'])
    Object.defineProperty(broken, property, {
      get() {
        throw new Error('getter failed')
      },
    })

  expect(isUnexpectedError(broken)).toBe(true)
})

test('prints a plain refusal without the version or issue link', () => {
  const result = failWith(`new Error('Pack "zod" is not selected.')`)

  expect(result.code).toBe(1)

  expect(result.stderr).toBe(
    `${terminalSymbols().fail} Pack "zod" is not selected.\n`,
  )
})

test.each([
  [`new TypeError('x is undefined')`, 'x is undefined'],
  ['new TypeError()', 'TypeError'],
  ['new AggregateError([])', 'AggregateError'],
  ['Object.create(null)', 'Atlas stopped on an error it cannot print.'],
  [`''`, 'Atlas stopped on an error with no message.'],
])('reports %s as unexpected', (thrower, message) => {
  const result = failWith(thrower)

  expect(result.code).toBe(1)

  expect(result.stderr).toBe(
    [`${terminalSymbols().fail} ${message}`, ...footer, ''].join('\n'),
  )
})

test('ATLAS_DEBUG prints the stack of a wrapped error and its causes', () => {
  const result = failWith(
    `new Error('Could not finish.', { cause: new TypeError('Inner failure.', { cause: 'root' }) })`,
    true,
  )

  expect(result.code).toBe(1)

  expect(result.stderr).toStartWith(
    `${terminalSymbols().fail} Could not finish.\n`,
  )

  expect(result.stderr).not.toContain('Report this error')
  expect(result.stderr).toContain('Error: Could not finish.\n    at ')

  expect(result.stderr).toContain(
    'Caused by: TypeError: Inner failure.\n    at ',
  )

  expect(result.stderr).toEndWith('Caused by: root\n')
})

import { expect, test } from 'bun:test'
import { powerShellWord } from '../../src/files/index.ts'

// PowerShell reads a word that starts with @ as splatting, $ as a variable,
// ( and { as an expression and # as a comment. It reads a word that starts
// like a number, such as 1kb, as a number.
const special = [
  '@profile',
  '$home',
  '(home)',
  '{home}',
  '#home',
  '~/home',
  '1kb',
  '.5kb',
  '-5',
  "'home'",
  '"home"',
  '+home',
]

test.each(special.map((value) => [value]))(
  'powerShellWord quotes %p',
  (value) => {
    expect(powerShellWord(value)).toBe(`'${value.replaceAll("'", "''")}'`)
  },
)

const plain = [
  'C:/Users/RUNNER~1/home',
  'C:\\Users\\it\\home',
  '/work/home',
  './profile',
  '.profile',
  'profile@work',
  '-profile',
  '_home',
]

test.each(plain.map((value) => [value]))(
  'powerShellWord leaves %p bare',
  (value) => {
    expect(powerShellWord(value)).toBe(value)
  },
)

const shell = Bun.which('pwsh') ?? Bun.which('powershell')

// Each word reaches a command as the value in argument mode. A command
// reads a bare word that starts with - as a parameter name, so Atlas prints
// such a home only after --home=, and this check leaves it out.
const readable = [...special, ...plain].filter(
  (value) => !powerShellWord(value).startsWith('-'),
)

test.skipIf(shell === null).each(readable.map((value) => [value]))(
  'PowerShell reads powerShellWord(%p) back as the value',
  (value) => {
    const result = Bun.spawnSync([
      shell!,
      '-NoProfile',
      '-Command',
      `Write-Output ${powerShellWord(value)}`,
    ])

    expect(result.stdout.toString().trimEnd()).toBe(value)
  },
)

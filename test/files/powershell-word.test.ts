import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, test } from 'bun:test'
import { childEnvironment } from '../support/child-environment.ts'
import {
  commandWord,
  powerShellString,
  powerShellWord,
} from '../../src/files/index.ts'
import { createProject, scopeFlags } from '../../src/project/index.ts'
import { scopeRemoveCommand } from '../../src/project/context.ts'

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

// A PowerShell string keeps a line break as itself, so a home with a
// control character would split the printed step across two lines.
test('commandWord gives no PowerShell word for a value with a control character', () => {
  expect(commandWord('/home/odd\n', 'win32')).toBeUndefined()
  expect(commandWord('a\rb', 'win32')).toBeUndefined()
  expect(commandWord('a\x7fb', 'win32')).toBe("'a\x7fb'")
})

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
    const result = Bun.spawnSync(
      [
        shell!,
        '-NoProfile',
        '-Command',
        `Write-Output ${powerShellWord(value)}`,
      ],
      { env: childEnvironment({}) },
    )

    expect(result.stdout.toString().trimEnd()).toBe(value)
  },
)

// PowerShell builds a native program's command line itself, so a word can
// reach a program differently than it reaches a cmdlet. Windows PowerShell
// 5.1 drops literal double quotes from such a command line, so these checks
// run only under PowerShell 7 (pwsh). The running Bun binary runs a script
// that prints the arguments it receives. Bun passes every argument after a
// script path to the script, while after -e it reads a word such as -profile
// as its own option.
const pwsh = Bun.which('pwsh')
const scripts = mkdtempSync(join(tmpdir(), 'native-arguments-'))
const script = join(scripts, 'arguments.js')
writeFileSync(script, 'console.log(JSON.stringify(process.argv.slice(2)))\n')
afterAll(() => rmSync(scripts, { recursive: true, force: true }))

function nativeArguments(words: string): string[] {
  const program = `${powerShellString(process.execPath)} ${powerShellString(script)}`

  const result = Bun.spawnSync(
    [pwsh!, '-NoProfile', '-Command', `& ${program} ${words}`],
    { env: childEnvironment({}) },
  )

  return JSON.parse(result.stdout.toString()) as string[]
}

test.skipIf(pwsh === null).each([...special, ...plain].map((value) => [value]))(
  'a native program reads powerShellWord(%p) back as the value',
  (value) => {
    expect(nativeArguments(powerShellWord(value))).toEqual([value])
  },
)

// A home that starts with - follows --home= in the same word, and a space
// makes PowerShell quote the value inside that word.
test.skipIf(pwsh === null)(
  'a native program reads a --home= step back as its options',
  () => {
    const home = '-my profile'

    const flags = scopeFlags(
      createProject(process.cwd(), 'user', home),
      'win32',
    )

    expect(flags).toBe(" --scope user --home='-my profile'")

    expect(nativeArguments(`sync${flags}`)).toEqual([
      'sync',
      '--scope',
      'user',
      `--home=${home}`,
    ])

    // An empty home is the bare word --home=, which no PowerShell mode drops.
    const empty = scopeFlags(createProject(process.cwd(), 'user', ''), 'win32')

    expect(nativeArguments(`sync${empty}`)).toEqual([
      'sync',
      '--scope',
      'user',
      '--home=',
    ])

    const remove = scopeRemoveCommand('-web', 'win32')!
    expect(remove).toBe("atlas scope remove '--' -web")

    expect(nativeArguments(remove.slice('atlas '.length))).toEqual([
      'scope',
      'remove',
      '--',
      '-web',
    ])
  },
)

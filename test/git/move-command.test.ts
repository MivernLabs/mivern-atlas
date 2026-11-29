import { join } from 'node:path'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { expect } from 'bun:test'
import { moveCommand } from '../../src/git/index.ts'
import {
  homesSupport,
  pasteCommand,
  powerShellTimeout,
  powerShellQuoted,
  shellQuoted,
  shownPath,
} from '../support/index.ts'

const { test, directory } = homesSupport

// A folder named name inside a fresh folder, holding SKILL.md, and the path
// next to it where the restore command moves it.
function folders(name: string) {
  const root = directory('atlas-move-')
  const from = join(root, name, 'previous')
  mkdirSync(from, { recursive: true })
  writeFileSync(join(from, 'SKILL.md'), 'Skill.\n')

  return { root, from, to: join(root, `${name} copy`) }
}

test.each([
  ['a space', 'my skill'],
  ['a quote', "it's"],
  ['typographic quotes', 'a‘b’c‚d‛e'],
  ['brackets', 'a[b]'],
  ['a wildcard', 'a*b?'],
])('moveCommand quotes paths with %s for mv and PowerShell', (_, name) => {
  // Windows refuses * and ? in a name, so these paths stay unwritten.
  const root = directory('atlas-move-')
  const from = join(root, name, 'previous')
  const to = join(root, `${name} copy`)

  expect(moveCommand(from, to, { cwd: root, platform: 'linux' })).toBe(
    `mv ${shellQuoted(from)} ${shellQuoted(to)}`,
  )

  expect(moveCommand(from, to, { cwd: root, platform: 'win32' })).toBe(
    `[System.IO.Directory]::Move(${powerShellQuoted(from)}, ${powerShellQuoted(to)})`,
  )
})

// A POSIX shell reads a control character only through printf, and a path
// that ends with a line break has no form on one line.
test('moveCommand writes a control character through printf and gives none for a trailing line break', () => {
  const root = directory('atlas-move-')

  expect(
    moveCommand(join(root, 'a\rb'), join(root, 'c'), {
      cwd: root,
      platform: 'linux',
    }),
  ).toBe(
    `mv "$(printf '${shownPath(join(root, 'a'))}\\rb')" ${shellQuoted(join(root, 'c'))}`,
  )

  expect(
    moveCommand(join(root, 'a\n'), join(root, 'c'), {
      cwd: root,
      platform: 'linux',
    }),
  ).toBeUndefined()

  expect(
    moveCommand(join(root, 'a'), join(root, 'c\n'), {
      cwd: root,
      platform: 'linux',
    }),
  ).toBeUndefined()
})

// From inside the folder it moves, the Windows command first leaves it, as
// the delete commands do.
test('moveCommand leaves the folder first on Windows when it runs inside it', () => {
  const { root, from, to } = folders('skill')
  const inner = join(from, 'nested')
  mkdirSync(inner)

  expect(moveCommand(from, to, { cwd: inner, platform: 'win32' })).toBe(
    `Set-Location -LiteralPath ${powerShellQuoted(join(root, 'skill'))}; [System.IO.Directory]::Move(${powerShellQuoted(from)}, ${powerShellQuoted(to)})`,
  )

  expect(moveCommand(from, to, { cwd: inner, platform: 'linux' })).toBe(
    `mv ${shellQuoted(from)} ${shellQuoted(to)}`,
  )
})

// Pasted into the platform's shell, the command moves the folder to the
// named path, also with brackets in its name, and leaves a folder whose
// name the brackets would match as a pattern.
test.each([
  ['a space', 'my skill'],
  ['brackets', 'a[b]'],
  ['a quote', "it's"],
])(
  'a pasted move command with %s moves the folder',
  (_, name) => {
    const { root, from, to } = folders(name)
    mkdirSync(join(root, 'ab'))
    const command = moveCommand(from, to, { cwd: root })!

    pasteCommand(command, root)

    expect(existsSync(from)).toBe(false)
    expect(readFileSync(join(to, 'SKILL.md'), 'utf8')).toBe('Skill.\n')
    expect(existsSync(join(root, 'ab'))).toBe(true)
  },
  powerShellTimeout,
)

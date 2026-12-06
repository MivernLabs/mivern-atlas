import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { checkoutCommands } from './checkout.ts'
import { fixture, put } from './personal-profile.ts'

export const skill =
  '---\nname: checkout\ndescription: Fixture.\n---\n\nPinned contents.\n'

export const crlf = skill.replaceAll('\n', '\r\n')
export const headline =
  'Skill "checkout" differs from its lock only in line endings.'
export const deletePattern =
  /(?:\brm -r\b|\bRemove-Item\b|Get-Item -LiteralPath)/

export function projectCopy(options: { adopt?: boolean } = {}) {
  const root = fixture()
  const home = fixture()
  const commands = checkoutCommands(home)
  const source = join(root, 'skills/source/SKILL.md')
  const copy = join(root, '.agents/skills/checkout')
  const file = join(copy, 'SKILL.md')

  commands.success(root, 'init')
  put(source, skill)

  if (options.adopt) put(file, skill)

  commands.success(root, 'skill', 'add', './skills/source', '--host', 'codex')
  writeFileSync(file, crlf)

  return { root, home, source, copy, file, ...commands }
}

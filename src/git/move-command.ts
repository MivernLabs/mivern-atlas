import { basename, dirname, join } from 'node:path'
import {
  inside,
  portablePath,
  shellWord,
  tryPhysicalPath,
} from '../files/index.ts'
import { powerShellString } from './delete-command.ts'

// The command a user runs to move the folder at from to the path to, or
// undefined when a path ends with a line break, which no POSIX word on one
// line can name. Both paths are physical, so the command moves that folder
// and not a link to it. mv and Move-Item move a folder into one that exists
// at to, so the advice says to move such a folder aside first. Move-Item
// cannot move the folder PowerShell runs in, so a command printed from
// inside the folder first changes to its parent on the same line. mv moves
// the folder a POSIX shell runs in.
export function moveCommand(
  from: string,
  to: string,
  options: { cwd?: string; platform?: NodeJS.Platform } = {},
): string | undefined {
  const { cwd = process.cwd(), platform = process.platform } = options
  const source = tryPhysicalPath(from) ?? from
  const parent = dirname(to)
  const target = join(tryPhysicalPath(parent) ?? parent, basename(to))

  if (platform !== 'win32') {
    const words = [
      shellWord(portablePath(source)),
      shellWord(portablePath(target)),
    ]

    return words.includes(undefined) ? undefined : `mv ${words.join(' ')}`
  }

  const here = tryPhysicalPath(cwd) ?? cwd

  const leave = inside(source, here)
    ? `Set-Location -LiteralPath ${powerShellString(portablePath(dirname(source)))}; `
    : ''

  return `${leave}Move-Item -LiteralPath ${powerShellString(portablePath(source))} -Destination ${powerShellString(portablePath(target))}`
}

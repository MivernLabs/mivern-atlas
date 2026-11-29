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
// and not a link to it. mv moves a folder into one that exists at to, so the
// advice says to move such a folder aside first. On Windows the command is
// .NET's Directory.Move, because Move-Item reads wildcards in its
// destination, so a path with brackets could name another folder.
// Directory.Move reads both paths literally and refuses a destination that
// exists. A command printed from inside the folder first changes to its
// parent on the same line, as the delete commands do, so the window's
// location does not stay in a folder that moves away. mv needs no such step.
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

  return `${leave}[System.IO.Directory]::Move(${powerShellString(portablePath(source))}, ${powerShellString(portablePath(target))})`
}

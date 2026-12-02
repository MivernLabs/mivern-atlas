import { shownPath } from './shown-path.ts'

// The commands Atlas prints to delete a folder outside Git or a link, as
// src/git/delete-command.ts quotes them on this platform. POSIX shells take
// rm with single quotes when the path needs them. Windows takes PowerShell
// commands with the path in a single-quoted string, where a quote doubles.
// Each helper shows the path first, as Atlas does.
export function shellQuoted(path: string): string {
  const shown = shownPath(path)

  return /^[\w./@:=+-]+$/.test(shown)
    ? shown
    : `'${shown.replaceAll("'", "'\\''")}'`
}

export function powerShellQuoted(path: string): string {
  return `'${shownPath(path).replace(/['‘’‚‛]/g, '$&$&')}'`
}

// A git argument in PowerShell, which needs quotes only for some characters.
// PowerShell expands ~ only at the start of a word.
export function powerShellWord(path: string): string {
  const shown = shownPath(path)

  return /^(?![.-]\d)[a-zA-Z_./\\-][\w./@:=+\\~-]*$/.test(shown)
    ? shown
    : powerShellQuoted(path)
}

const windows = process.platform === 'win32'

// A path in a command Atlas prints, such as the value of --home, quoted for
// the shell of this platform.
export function shellArgument(path: string): string {
  return windows ? powerShellWord(path) : shellQuoted(path)
}

export function folderDeleteCommand(path: string): string {
  return windows
    ? `Remove-Item -LiteralPath ${powerShellQuoted(path)} -Recurse -Force`
    : `rm -r ${shellQuoted(path)}`
}

export function linkDeleteCommand(path: string): string {
  return windows
    ? `(Get-Item -LiteralPath ${powerShellQuoted(path)} -Force).Delete()`
    : `rm ${shellQuoted(path)}`
}

// The command Atlas prints to move a folder back from a staging folder.
export function folderMoveCommand(from: string, to: string): string {
  return windows
    ? `[System.IO.Directory]::Move(${powerShellQuoted(from)}, ${powerShellQuoted(to)})`
    : `mv ${shellQuoted(from)} ${shellQuoted(to)}`
}

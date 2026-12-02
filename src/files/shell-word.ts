export const lineBreakReason =
  'Atlas prints no command for a path that ends in a line break.'

// The reason commandWord gives no word for a path on this platform.
export function unprintablePathReason(
  platform: NodeJS.Platform = process.platform,
): string {
  return platform === 'win32'
    ? 'Atlas prints no command for a path that holds a control character.'
    : lineBreakReason
}

// Quote a path for a command line the user can paste into any POSIX shell,
// or undefined when no word on one line names it. A control character, such
// as a carriage return, would reach the terminal as itself, and POSIX sh has
// no escape for it inside quotes. dash, the sh of Debian and Ubuntu, does
// not read bash's $'...'. So a value with a control character is the output
// of printf, whose format writes each control character as an escape,
// quoted as one word. Command substitution drops trailing newlines, so a
// value that ends with one would name another path, and the caller prints
// no command.
export function shellWord(value: string): string | undefined {
  if (value.endsWith('\n')) return undefined
  if (/^[\w./@:=+-]+$/.test(value)) return value

  if (!/[\x00-\x1f\x7f]/.test(value))
    return `'${value.replaceAll("'", "'\\''")}'`

  return `"$(printf '${printfFormat(value)}')"`
}

const printfEscapes: Record<string, string> = {
  '\\': '\\\\',
  '%': '%%',
  "'": "'\\''",
  // Interactive bash and zsh expand ! inside double quotes, which hold the
  // command substitution, so it takes an octal escape.
  '!': '\\041',
  '\t': '\\t',
  '\n': '\\n',
  '\v': '\\v',
  '\f': '\\f',
  '\r': '\\r',
}

// A printf format that writes value. A leading dash takes an octal escape, so
// printf does not read the format as an option.
function printfFormat(value: string): string {
  const escaped = value.replace(
    /[\\%'!\x00-\x1f\x7f]/g,
    (char) =>
      printfEscapes[char] ??
      `\\${char.charCodeAt(0).toString(8).padStart(3, '0')}`,
  )

  return escaped.startsWith('-') ? `\\055${escaped.slice(1)}` : escaped
}

// PowerShell reads ', ‘, ’, ‚ and ‛ as single quotes, so each one doubles
// inside a single-quoted string, which expands nothing else.
export function powerShellString(value: string): string {
  return `'${value.replace(/['‘’‚‛]/g, '$&$&')}'`
}

// A word that PowerShell passes to a program as written, or the value in a
// single-quoted string. PowerShell reads a word that starts with @, $, (,
// {, #, a quote or ~ as syntax, and one that starts like a number, such as
// 1kb, as a number, so the bare word starts with a letter, _, ., /, \ or -
// and no digit follows a leading . or -. PowerShell 7.4 expands ~ only at
// the start of a word, so a short folder name such as RUNNER~1 needs no
// quotes.
export function powerShellWord(value: string): string {
  return bareWord.test(value) ? value : powerShellString(value)
}

const bareWord = /^(?![.-]\d)[a-zA-Z_./\\-][\w./@:=+\\~-]*$/

// A path quoted for the shell that the user pastes a command into on this
// platform: PowerShell on Windows and any POSIX shell elsewhere. It is
// undefined when no word on one line names the path. A PowerShell string
// keeps a control character as itself, so a line break would split the
// command across two lines. On Windows a value with a character from 0x00
// to 0x1F gets no word. Windows forbids those characters in names, so no
// real Windows path loses its command.
export function commandWord(
  value: string,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (platform !== 'win32') return shellWord(value)
  if (/[\x00-\x1f]/.test(value)) return undefined

  return powerShellWord(value)
}

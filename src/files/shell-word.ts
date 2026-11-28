// The reason Atlas gives when it prints no command for a value.
export const lineBreakReason =
  'Atlas prints no command for a path that ends in a line break.'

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

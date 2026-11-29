/* eslint no-console: "off" -- Bun preloads can wrap the global console methods. */

export function writeStdoutLine(text: string): void {
  console.log(text)
}

export function writeStderrLine(text: string): void {
  // Bun's console adds ANSI codes to stderr under FORCE_COLOR.
  console.error(text)
}

export function writeStderr(text: string): void {
  process.stderr.write(text)
}

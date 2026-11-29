/* eslint no-console: "off" -- Bun preloads can wrap the global console methods. */

export function writeStdoutLine(text: string): void {
  console.log(text)
}

export function writeStderrLine(text: string): void {
  process.stderr.write(text + '\n')
}

export function writeStderr(text: string): void {
  process.stderr.write(text)
}

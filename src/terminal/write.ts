import { error, log } from 'node:console'

export function writeStdoutLine(text: string): void {
  log(text)
}

export function writeStderrLine(text: string): void {
  // Bun's console adds ANSI codes to stderr under FORCE_COLOR.
  error(text)
}

export function writeStderr(text: string): void {
  process.stderr.write(text)
}

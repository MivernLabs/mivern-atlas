import { renderStatusLine, type OutputLine } from '../output/index.ts'
import {
  createStyle,
  writeStderrLine,
  writeStdoutLine,
} from '../terminal/index.ts'

export function writeStatusLines(lines: readonly OutputLine[]): void {
  const stdout = createStyle(process.stdout)
  const stderr = createStyle(process.stderr)

  for (const line of lines) {
    if (typeof line !== 'string' && 'tone' in line && line.tone === 'warning')
      writeStderrLine(renderStatusLine(line, stderr))
    else writeStdoutLine(renderStatusLine(line, stdout))
  }
}

export function writeErrorLines(lines: readonly OutputLine[]): void {
  const stderr = createStyle(process.stderr)

  for (const line of lines) writeStderrLine(renderStatusLine(line, stderr))
}

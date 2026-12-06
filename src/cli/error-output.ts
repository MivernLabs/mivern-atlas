import { type AtlasError } from '../errors/index.ts'
import {
  mark,
  renderLine,
  renderStatusLine,
  symbol,
  toned,
  type OutputPart,
} from '../output/index.ts'
import { createStyle, writeStderrLine, type Style } from '../terminal/index.ts'

export function renderError(error: AtlasError, style: Style): string {
  const lines = [
    renderStatusLine(toned('error', [mark('verb', error.what)]), style),
  ]

  if (error.suggestions.length) {
    const names = error.suggestions.map(style.accent).join(', ')
    lines.push(`  Did you mean ${names}?`)
  }

  if (error.why) lines.push(`  ${style.dim(error.why)}`)

  for (const detail of error.details) {
    for (const line of detail.split('\n')) lines.push(`  ${style.dim(line)}`)
  }

  // A step can span lines, such as a delete command under its lead-in.
  // Continuation lines start at the step text column, after the arrow.
  const prefix: OutputPart[] = ['  ', symbol('next'), ' ']
  const continuation = ' '.repeat(Bun.stringWidth(renderLine(prefix, style)))

  for (const next of error.next) {
    const parts = typeof next === 'string' ? [next] : next
    const text = renderLine([...prefix, ...parts], style)

    lines.push(text.replaceAll('\n', `\n${continuation}`))
  }

  return lines.join('\n')
}

export function writeAtlasError(error: AtlasError): void {
  writeStderrLine(renderError(error, createStyle(process.stderr)))
}

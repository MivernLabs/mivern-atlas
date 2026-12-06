import { type ErrorDetails } from '../errors/index.ts'
import {
  mark,
  renderLine,
  renderStatusLine,
  symbol,
  toned,
} from '../output/index.ts'
import { createStyle, writeStderrLine, type Style } from '../terminal/index.ts'

type ErrorOutput = ErrorDetails & {
  readonly what: string
  readonly code?: string
}

export function renderError(error: ErrorOutput, style: Style): string {
  const lines = [
    renderStatusLine(toned('error', [mark('verb', error.what)]), style),
  ]

  if (error.suggestions?.length) {
    const names = error.suggestions.map(style.accent).join(', ')
    lines.push(`  Did you mean ${names}?`)
  }

  if (error.why) lines.push(`  ${style.dim(error.why)}`)

  for (const detail of error.details ?? []) {
    for (const line of detail.split('\n')) lines.push(`  ${style.dim(line)}`)
  }

  for (const next of error.next ?? []) {
    const parts = typeof next === 'string' ? [next] : next
    lines.push(renderLine(['  ', symbol('next'), ' ', ...parts], style))
  }

  if (error.code !== undefined) lines.push(`  ${style.dim(`[${error.code}]`)}`)

  return lines.join('\n')
}

export function writeError(error: ErrorOutput): void {
  writeStderrLine(renderError(error, createStyle(process.stderr)))
}

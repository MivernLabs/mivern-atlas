import { lineEnding } from '../files/index.ts'

// A directory path in .gitattributes needs an explicit recursive suffix.
// Quote first for the pattern matcher, then for Git's double-quoted syntax.
export function attributesPattern(route: string, recursive = false): string {
  const pattern =
    '/' + route.replace(/[\\*?\[]/g, '\\$&') + (recursive ? '/**' : '')

  const escaped = pattern.replace(/["\\\x00-\x20\x7f]/g, (char) => {
    if (char === ' ') return char
    if (char === '"' || char === '\\') return '\\' + char

    return '\\' + char.charCodeAt(0).toString(8).padStart(3, '0')
  })

  return /[ "\\]/.test(escaped) ? `"${escaped}"` : escaped
}

export function appendAttributes(
  current: Buffer | undefined,
  patterns: readonly string[],
): Buffer | undefined {
  const text = current?.toString('utf8') ?? ''
  const existing = text.replace(/^\uFEFF/, '').split(/\r?\n/)

  const missing = patterns.filter((pattern) => {
    return !existing.some((line) => {
      const rule = line.trimStart()

      if (!rule.startsWith(pattern)) return false

      // Git applies the last assignment for an attribute on a line.
      const rest = rule.slice(pattern.length)
      const assignments = rest.trim().split(/\s+/)

      const textAttribute = assignments.findLast(
        (value) => value === 'binary' || /^(?:[-!]?text)(?:=|$)/.test(value),
      )

      return (
        /^[ \t]/.test(rest) &&
        textAttribute !== undefined &&
        ['-text', 'binary'].includes(textAttribute)
      )
    })
  })

  if (missing.length === 0) return undefined

  const newline = lineEnding(text)
  const separator = current?.length && current.at(-1) !== 10 ? newline : ''

  const added = Buffer.from(
    separator + missing.map(textAttributeRule).join(newline) + newline,
  )

  return current === undefined ? added : Buffer.concat([current, added])
}

export function textAttributeRule(pattern: string): string {
  return pattern + ' -text'
}

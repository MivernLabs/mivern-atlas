import { lineEnding } from '../files/index.ts'

// A directory path in .gitattributes needs an explicit recursive suffix.
// Quote first for the pattern matcher, then for Git's double-quoted syntax.
export function skillFolderAttribute(route: string): string {
  const pattern = '/' + route.replace(/[\\*?\[]/g, '\\$&') + '/**'

  const escaped = pattern.replace(/["\\\x00-\x20\x7f]/g, (char) => {
    if (char === ' ') return char
    if (char === '"' || char === '\\') return '\\' + char

    return '\\' + char.charCodeAt(0).toString(8).padStart(3, '0')
  })

  return (/[ "\\]/.test(escaped) ? `"${escaped}"` : escaped) + ' -text'
}

export function appendAttributes(
  current: Buffer | undefined,
  attributes: readonly string[],
): Buffer | undefined {
  const text = current?.toString('utf8') ?? ''
  const existing = text.replace(/^\uFEFF/, '').split(/\r?\n/)

  const missing = attributes.filter((entry) => {
    const pattern = entry.slice(0, -' -text'.length)

    return !existing.some((line) => {
      const rule = line.trimStart()

      if (!rule.startsWith(pattern)) return false

      // Git applies the last assignment for an attribute on a line.
      const rest = rule.slice(pattern.length)
      const assignments = rest.trim().split(/\s+/)

      return (
        /^[ \t]/.test(rest) &&
        assignments.findLast((value) => /^(?:[-!]?text)(?:=|$)/.test(value)) ===
          '-text'
      )
    })
  })

  if (missing.length === 0) return undefined

  const newline = lineEnding(text)
  const separator = current?.length && current.at(-1) !== 10 ? newline : ''
  const added = Buffer.from(separator + missing.join(newline) + newline)

  return current === undefined ? added : Buffer.concat([current, added])
}

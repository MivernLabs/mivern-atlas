type PackSection = {
  readonly title: string
  readonly text: string
}

// Keep the source lines of each section so callers can count or compare them.
export function packSections(markdown: string): PackSection[] {
  const result: PackSection[] = []
  let fence: string | undefined
  let title = ''
  let lines: string[] = []

  for (const line of markdown.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)

    if (fence !== undefined) {
      if (marker && marker[1]!.startsWith(fence) && !marker[2]!.trim())
        fence = undefined
    } else if (marker) {
      fence = marker[1]
    } else if (/^ {0,3}##\s+\S/.test(line)) {
      if (lines.length) result.push({ title, text: lines.join('\n') + '\n' })

      title = line.trim()
      lines = []
    }

    lines.push(line)
  }

  result.push({ title, text: lines.join('\n') })

  return result
}

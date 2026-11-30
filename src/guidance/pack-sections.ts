type PackSection = {
  readonly title: string | undefined
  readonly heading: string
  readonly text: string
}

const fenceMarker = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/
const headingMarker = /^ {0,3}##(?=[ \t]|$)([^\r\n]*)$/
const commentStart = /^ {0,3}<!--/

// Split at top-level ATX headings while retaining the original bytes.
export function packSections(markdown: string): PackSection[] {
  const result: PackSection[] = []
  let fence: string | undefined
  let inComment = false
  let title: string | undefined
  let heading = ''
  let lines: string[] = []

  for (const raw of markdown.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw

    if (inComment || (fence === undefined && commentStart.test(line))) {
      inComment = !line.includes('-->')
    } else {
      const marker = fenceMarker.exec(line)
      const delimiter = marker?.[1]
      const info = marker?.[2] ?? ''

      if (fence !== undefined) {
        if (delimiter?.startsWith(fence) && /^[ \t]*$/.test(info))
          fence = undefined
      } else if (
        delimiter &&
        (!delimiter.startsWith('`') || !info.includes('`'))
      ) {
        fence = delimiter
      } else {
        const match = headingMarker.exec(line)

        if (match) {
          if (lines.length)
            result.push({ title, heading, text: lines.join('\n') + '\n' })

          title = line.trim()

          heading = (match[1] ?? '')
            .replace(/[ \t]+#+[ \t]*$/, '')
            .replace(/^[ \t]+|[ \t]+$/g, '')

          lines = []
        }
      }
    }

    lines.push(raw)
  }

  result.push({ title, heading, text: lines.join('\n') })

  return result
}

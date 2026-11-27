const versionHeading = /^## \[([^\]]+)\](?: - \d{4}-\d{2}-\d{2})?[ \t]*$/
const fenceLine = /^ {0,3}(`{3,}|~{3,})(.*)$/
const reference = /^ {0,3}\[[^\]]+\]:[ \t]*\S/

export function releaseNotes(changelog: string, version: string): string {
  const notes: string[] = []
  let selected = false
  let fence = ''
  let end = 0

  for (const line of changelog.split(/\r?\n/)) {
    const delimiter = fenceLine.exec(line)?.[1]

    if (!fence && /^## /.test(line)) {
      if (selected) break

      selected = versionHeading.exec(line)?.[1] === version

      continue
    }

    if (selected) {
      notes.push(line)

      if (fence || (line.trim() && !reference.test(line))) end = notes.length
    }

    if (delimiter) {
      const rest = line.trimStart().slice(delimiter.length)

      if (fence) {
        if (delimiter.startsWith(fence) && !rest.trim()) fence = ''
      } else if (!delimiter.startsWith('`') || !rest.includes('`')) {
        fence = delimiter
      }
    }
  }

  return notes.slice(0, end).join('\n').trim()
}

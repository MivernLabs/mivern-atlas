import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { version } from '../../package.json'
import { site } from './markdown.ts'

const docsLink = /https?:\/\/docs\.mivern\.ai\b[^\s)"'`<>]*/gi

const atlasVersion =
  /(?:\bAtlas\s+(?:(?:version|release)\s+)?`?v?|@mivernlabs\/atlas@|MivernLabs\/mivern-atlas\/releases\/tag\/v|MivernLabs\/mivern-atlas\s+--ref\s+["\x27]?v)(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)/gi

function markdownFiles(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith('.')) return []

    const file = join(root, entry.name)

    if (entry.isDirectory()) return markdownFiles(file)

    return entry.isFile() && /\.mdx?$/.test(entry.name) ? [file] : []
  })
}

export function checkPages(root: string): void {
  const files = markdownFiles(root)

  const pages = new Set(
    files.map((file) =>
      relative(root, file)
        .split(sep)
        .join('/')
        .replace(/\.mdx?$/, '')
        .replace(/(^|\/)index$/, ''),
    ),
  )

  const errors: string[] = []

  for (const file of files) {
    const content = readFileSync(file, 'utf8')
    const path = relative(root, file)

    for (const [link] of content.matchAll(docsLink)) {
      const target = link.split(/[?#]/, 1)[0]!.replace(/\/$/, '')

      if (target === site && pages.has('')) continue

      if (
        !target.startsWith(site + '/') ||
        !pages.has(target.slice(site.length + 1))
      ) {
        errors.push(
          `${path}: ${link} must point to an existing page under ${site}.`,
        )
      }
    }

    for (const [label, found] of content.matchAll(atlasVersion)) {
      if (found !== version) {
        errors.push(
          `${path}: "${label}" disagrees with Atlas ${version} in package.json.`,
        )
      }
    }
  }

  if (errors.length > 0) throw new Error(errors.join('\n'))
}

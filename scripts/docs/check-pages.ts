import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { version } from './release.json'
import { site } from './markdown.ts'

const docsLink = /https?:\/\/docs\.mivern\.ai\b[^\s)"'`<>]*/gi

// Install commands and release links must name the release the docs
// describe. Prose may name that release or an earlier one, as in "Atlas 0.2.0
// does not read them".
const installVersion =
  /(?:@mivernlabs\/atlas@|MivernLabs\/mivern-atlas\/releases\/tag\/v|MivernLabs\/mivern-atlas\s+--ref\s+["\x27]?v)(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)/gi

const proseVersion =
  /\bAtlas\s+(?:(?:version|release)\s+)?`?v?(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)/gi

function released(found: string): boolean {
  if (found === version) return true

  const parts = (value: string) =>
    /^\d+\.\d+\.\d+$/.test(value) ? value.split('.').map(Number) : undefined

  const a = parts(found)
  const b = parts(version)

  if (!a || !b) return false

  const difference = a.map((part, index) => part - b[index]!).find(Boolean)

  return (difference ?? 0) < 0
}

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

    for (const [label, found] of content.matchAll(installVersion)) {
      if (found !== version) {
        errors.push(
          `${path}: "${label}" disagrees with Atlas ${version} in scripts/docs/release.json.`,
        )
      }
    }

    for (const [label, found] of content.matchAll(proseVersion)) {
      if (!released(found!)) {
        errors.push(
          `${path}: "${label}" names a release after Atlas ${version} in scripts/docs/release.json.`,
        )
      }
    }
  }

  if (errors.length > 0) throw new Error(errors.join('\n'))
}

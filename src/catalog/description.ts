export function packDescription(markdown: string): string | null {
  const text = Bun.stripANSI(markdown).trim().replace(/\r\n?/g, '\n')
  const title = /^#\s+([^\n]+)\n?/.exec(text)
  const body = text.slice(title?.[0].length ?? 0).trimStart()
  const intro = body.split(/\n\s*\n/, 1)[0] ?? ''
  const summary = /^Select this pack for\s+(.+)/is.exec(intro)?.[1]

  const line =
    summary ?? title?.[1] ?? (/^[\p{L}\p{N}]/u.test(intro) ? intro : '')

  // Catalog text is untrusted terminal data.
  const plain = line.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim()

  return plain || null
}

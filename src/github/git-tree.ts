import { maxArchiveBytes } from './limits.ts'

export type GitEntry = { path: string; sha: string; size: number; type: string }

export function parseGitTree(
  stdout: Buffer,
  rejected: () => Error,
  oversized: () => Error,
): Map<string, GitEntry> {
  const entries = new Map<string, GitEntry>()
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  let expanded = 0

  // Latin-1 preserves byte offsets while we split records and decode each name.
  for (const row of stdout.toString('latin1').split('\0')) {
    if (!row) continue

    const match =
      /^(\d{6}) (blob|tree|commit) ([0-9a-f]{40}) +(-|\d+)\t([\s\S]+)$/.exec(
        row,
      )

    if (!match) throw rejected()

    const [, mode, kind, sha, length, name] = match

    if (!sha || !name) throw rejected()

    const size = length === '-' ? 0 : Number(length)
    expanded += size

    if (expanded > maxArchiveBytes) throw oversized()

    let path: string

    try {
      path = decoder.decode(Buffer.from(name, 'latin1'))
    } catch {
      continue
    }

    if (entries.has(path)) throw rejected()

    const type =
      kind === 'tree'
        ? 'dir'
        : kind === 'commit'
          ? 'submodule'
          : mode === '120000'
            ? 'symlink'
            : 'file'

    entries.set(path, { path, sha, size, type })
  }

  return entries
}

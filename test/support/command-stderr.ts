const reports = new Set(['add', 'init', 'remove', 'sync', 'update'])

// Leave warnings and errors intact. Strip only the enclosing report from a
// command that emits it, whether the mark is plain or colored.
export function commandStderr(text: string, args: readonly string[]): string {
  const [command] = args

  if (
    command === undefined ||
    !reports.has(command) ||
    args.includes('--dry-run')
  )
    return text

  const first = text.indexOf('\n')
  const last = text.lastIndexOf('\n', text.length - 2) + 1

  if (
    first < 0 ||
    last <= first ||
    !/^(?:\[atlas\]|■) atlas \S+ [·-] \d+ packs? pinned [·-] \d+ hosts?$/.test(
      Bun.stripANSI(text.slice(0, first)),
    ) ||
    !/^(?:\[atlas\]|■) done in \d+\.\d{1,2} s\n$/.test(
      Bun.stripANSI(text.slice(last)),
    )
  )
    return text

  return text.slice(first + 1, last)
}

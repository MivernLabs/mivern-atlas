import leven from 'leven'

// The edits a candidate may differ by. A short input reaches many unrelated
// words within two edits, such as "go" and "zod", so it gets one edit, and a
// one-character input gets no suggestions at all.
function editLimit(input: string): number {
  if (input.length <= 1) return 0

  return input.length <= 3 ? 1 : 2
}

export function suggest(
  input: string,
  candidates: Iterable<string>,
  preferred: ReadonlySet<string> = new Set(),
): string[] {
  const limit = editLimit(input)

  if (limit === 0) return []

  return [...new Set(candidates)]
    .filter((candidate) => candidate !== input)
    .map((candidate) => ({
      candidate,
      distance: leven(input, candidate),
      preferred: Number(preferred.has(candidate)),
    }))
    .filter(
      ({ candidate, distance }) =>
        candidate.startsWith(input) || distance <= limit,
    )
    .sort((a, b) => b.preferred - a.preferred || a.distance - b.distance)
    .map(({ candidate }) => candidate)
}

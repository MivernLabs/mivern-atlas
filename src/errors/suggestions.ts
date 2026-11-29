import leven from 'leven'

export function suggest(
  input: string,
  candidates: Iterable<string>,
  preferred: ReadonlySet<string> = new Set(),
): string[] {
  return [...new Set(candidates)]
    .filter((candidate) => candidate !== input)
    .map((candidate) => ({
      candidate,
      distance: leven(input, candidate),
      preferred: Number(preferred.has(candidate)),
    }))
    .filter(
      ({ candidate, distance }) => candidate.startsWith(input) || distance <= 2,
    )
    .sort((a, b) => b.preferred - a.preferred || a.distance - b.distance)
    .map(({ candidate }) => candidate)
}

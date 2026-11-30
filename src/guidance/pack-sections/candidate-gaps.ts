// A stretch between two ATX headings, by source line, that holds setext
// headings.
export type Gap = { readonly after: number; readonly before: number }

// The setext candidates inside each gap. Candidates and gaps both run in
// source order, so one pointer reads each candidate a bounded number of
// times.
export function candidatesInGaps(
  candidates: readonly number[],
  gaps: readonly Gap[],
): number[][] {
  let index = 0

  return gaps.map(({ after, before }) => {
    while (index < candidates.length && candidates[index]! <= after) index += 1

    const start = index

    while (index < candidates.length && candidates[index]! < before) index += 1

    return candidates.slice(start, index)
  })
}

import { type PathValue } from '../files/index.ts'
import { markerSourceMatches, ownershipAt } from './ownership.ts'

// A source conflict takes precedence over the checksum in the foreign marker.
// This check accepts sources from earlier versions without authorizing removal.
export function hasForeignMarker(
  copy: string,
  source: string,
  home: PathValue | undefined,
  options: Parameters<typeof markerSourceMatches>[3],
): boolean {
  const installed = ownershipAt(copy, home !== undefined)

  return !!installed && !markerSourceMatches(installed, source, home, options)
}

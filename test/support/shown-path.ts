import { sep } from 'node:path'

// A path as Atlas shows it: with "/" on every platform. Tests compare every
// printed path through this helper, so a change to how Atlas shows Windows
// paths changes one place.
export function shownPath(path: string): string {
  return path.split(sep).join('/')
}

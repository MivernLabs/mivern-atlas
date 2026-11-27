import { sep } from 'node:path'

// A path as Atlas shows it: with "/" on every platform.
export function shownPath(path: string): string {
  return path.split(sep).join('/')
}

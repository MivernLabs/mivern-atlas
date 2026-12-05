import { mkdtempSync } from 'node:fs'
import nativePath from 'node:path'
import { withWindowsIoPath } from './windows-io-path.ts'

// Bun passes the mkdtemp template to libuv without converting it to a
// Windows extended-length path. Keep that spelling inside this call.
export function temporaryDirectory(
  prefix: string,
  {
    path = nativePath,
    make = (prefix) => mkdtempSync(prefix),
  }: { path?: typeof nativePath.win32; make?: (prefix: string) => string } = {},
): string {
  return withWindowsIoPath(
    prefix,
    (input) => {
      const created = make(input)

      return input === prefix
        ? created
        : path.join(path.dirname(prefix), path.basename(created))
    },
    path,
  )
}

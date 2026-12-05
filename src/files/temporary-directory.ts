import { mkdtempSync } from 'node:fs'
import { basename, dirname, join, toNamespacedPath } from 'node:path'

// Bun passes the mkdtemp template to libuv without converting it to a
// Windows extended-length path. Keep that spelling inside this call.
export function temporaryDirectory(prefix: string): string {
  const namespaced = toNamespacedPath(prefix)

  if (namespaced === prefix) return mkdtempSync(prefix)

  try {
    return join(dirname(prefix), basename(mkdtempSync(namespaced)))
  } catch (error) {
    const failure = error as NodeJS.ErrnoException
    const escaped = (path: string) => path.replaceAll('\\', '\\\\')

    failure.message = failure.message
      .replaceAll(escaped(namespaced), () => escaped(prefix))
      .replaceAll(namespaced, () => prefix)

    if (failure.path !== undefined)
      failure.path = failure.path.replace(namespaced, () => prefix)

    throw failure
  }
}

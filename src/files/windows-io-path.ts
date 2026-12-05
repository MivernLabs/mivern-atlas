import nativePath from 'node:path'

// Keep the extended spelling at the filesystem boundary, including when
// Bun includes the original argument (sometimes escaped) in its error.
export function withWindowsIoPath<T>(
  path: string,
  operation: (path: string) => T,
  paths: typeof nativePath.win32 = nativePath,
): T {
  const namespaced = paths.toNamespacedPath(path)

  if (namespaced === path) return operation(path)

  try {
    return operation(namespaced)
  } catch (error) {
    const failure = error as NodeJS.ErrnoException
    const escaped = (value: string) => value.replaceAll('\\', '\\\\')

    failure.message = failure.message
      .replaceAll(escaped(namespaced), () => escaped(path))
      .replaceAll(namespaced, () => path)

    if (failure.path !== undefined)
      failure.path = failure.path.replace(namespaced, () => path)

    throw failure
  }
}

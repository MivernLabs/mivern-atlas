import { posix } from 'node:path'
import { isResourcePath } from '../catalog/index.ts'

export const pythonCacheDirectory = '__pycache__'

// Work with resource paths so spelling and directory boundaries match the pin.
export function isPythonBytecode(
  path: string,
  hasSource: (path: string) => boolean,
): boolean {
  if (!path.endsWith('.pyc') || !isResourcePath(path)) return false

  const directory = posix.dirname(path)
  const stem = posix.basename(path, '.pyc')

  if (posix.basename(directory) !== pythonCacheDirectory)
    return hasSource(path.slice(0, -1))

  const parent = posix.dirname(directory)

  const matches = (tagged: string) => {
    const tag = tagged.lastIndexOf('.')

    return (
      tag > 0 &&
      /^[A-Za-z0-9_-]+$/.test(tagged.slice(tag + 1)) &&
      hasSource(posix.join(parent, tagged.slice(0, tag) + '.py'))
    )
  }

  const optimized = stem.replace(/\.opt-[0-9]+$/, '')

  return matches(stem) || (optimized !== stem && matches(optimized))
}

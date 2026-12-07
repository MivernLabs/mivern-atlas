import { statSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { tryPhysicalPath } from '../files/index.ts'
import { record } from '../json/index.ts'

export function trustedCodexConfigDirectories(
  projects: Readonly<Record<string, unknown>>,
  walk: readonly string[],
): string[] {
  // Codex looks up trust for the layer directory, the project marker root,
  // then the Git checkout root.
  const markerRoot = walk[0]
  let checkout = walk.at(-1)

  while (checkout && !codexConfigMarker(checkout, '.git')) {
    const parent = dirname(checkout)
    checkout = parent === checkout ? undefined : parent
  }

  return walk.filter((directory) => {
    for (const path of new Set([directory, markerRoot, checkout])) {
      if (path === undefined) continue

      const trust = savedCodexTrust(projects, path)

      if (trust !== undefined) return trust === 'trusted'
    }

    return false
  })
}

export function codexConfigMarker(directory: string, name: string): boolean {
  const path = join(directory, name)

  try {
    const entry = statSync(path, { throwIfNoEntry: false })

    return (
      entry !== undefined &&
      (name !== '.git' ||
        !entry.isDirectory() ||
        statSync(join(path, 'HEAD'), { throwIfNoEntry: false }) !== undefined)
    )
  } catch {
    return false
  }
}

function savedCodexTrust(
  projects: Readonly<Record<string, unknown>>,
  path: string,
): 'trusted' | 'untrusted' | undefined {
  const key = (value: string) =>
    process.platform === 'win32' ? normalize(value).toLowerCase() : value

  const physical = tryPhysicalPath(path) ?? path

  for (const spelling of new Set([physical, path])) {
    const level = Object.entries(projects).find(
      ([candidate]) => key(candidate) === key(spelling),
    )?.[1]

    if (
      record(level) &&
      (level.trust_level === 'trusted' || level.trust_level === 'untrusted')
    )
      return level.trust_level
  }

  return undefined
}

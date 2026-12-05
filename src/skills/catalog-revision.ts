import { type InstalledPin } from './ownership.ts'

export function sameCatalogVersion(
  current: Pick<InstalledPin, 'source' | 'revision'>,
  candidate: Pick<InstalledPin, 'source' | 'revision'>,
): boolean {
  if (
    current.source !== candidate.source ||
    !current.source.startsWith('github:')
  )
    return false

  const revision = /^(\d+\.\d+\.\d+)@[a-f0-9]{40}$/
  const version = revision.exec(current.revision ?? '')?.[1]

  return (
    version !== undefined &&
    revision.exec(candidate.revision ?? '')?.[1] === version
  )
}

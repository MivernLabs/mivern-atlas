import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { rmSync, realpathSync, mkdtempSync } from 'node:fs'
import { type LockedPack, guidanceDigest } from '../../src/lock/index.ts'
const directories: string[] = []

export const commit = '0123456789abcdef0123456789abcdef01234567'

export function failure(action: () => unknown) {
  try {
    action()
  } catch (error) {
    return (error as Error).message
  }

  throw new Error('Expected the call to throw.')
}

export function removeFixtures(): void {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true })
}

export function workspace() {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'atlas-lock-')))
  directories.push(directory)

  return directory
}

export function pinFor(markdown: string): LockedPack {
  return {
    version: '1.0.0',
    sha256: guidanceDigest(markdown),
    source: 'local:packs',
  }
}

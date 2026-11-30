import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { type GithubSource } from '../github/index.ts'
import { identifier, versionPattern } from './pack-name.ts'
import { sourceStat } from './sources.ts'

export function packFileVersions(files: readonly string[]): string[] {
  const versions = files
    .map((file) => file.replace(/\.(?:json|md)$/, ''))
    .filter((version) => versionPattern.test(version))

  return [...new Set(versions)].sort((a, b) => Bun.semver.order(b, a))
}

export function latestPackVersion(
  files: readonly string[],
): string | undefined {
  return packFileVersions(files)[0]
}

export function localPackFolders(
  catalog: string,
  onUnreadable?: (name: string, error: unknown) => void,
): string[] {
  return readdirSync(catalog, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .filter((entry) => {
      if (!identifier.test(entry.name)) return false
      if (entry.isDirectory()) return true
      if (!entry.isSymbolicLink()) return false

      try {
        return sourceStat(join(catalog, entry.name))?.isDirectory() === true
      } catch (error) {
        if (onUnreadable === undefined) throw error

        onUnreadable(entry.name, error)

        return false
      }
    })
    .map(({ name }) => name)
}

export function localPackFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true })
    .filter(
      (file) =>
        (file.isFile() || file.isSymbolicLink()) &&
        /\.(json|md)$/.test(file.name),
    )
    .map((file) => file.name)
}

export function githubPackLocation(source: GithubSource): string {
  const repo = source.repo
    .replace(/^https:\/\/github\.com\//, '')
    .replace(/\.git$/, '')
    .toLowerCase()

  return `github:${repo}:${source.path ?? ''}`
}

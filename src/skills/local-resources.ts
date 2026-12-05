import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isResourcePath } from '../catalog/index.ts'
import { isProgrammingError } from '../errors/index.ts'
import {
  isAccessDenied,
  portablePath,
  readLookupMessage,
  stat,
  type ReadKind,
} from '../files/index.ts'
import {
  type SkillFile,
  maxFiles,
  maxBytes,
  skillLimitMessage,
} from './state/index.ts'
import { isPythonBytecode, pythonCacheDirectory } from './python-cache.ts'

export const marker = '.atlas-skill.json'

export class UnsupportedSkillResource extends Error {}

export class SkillResourceLimit extends UnsupportedSkillResource {}

export class HardLinkedResource extends UnsupportedSkillResource {}

type Mode = 'source' | 'adopt' | 'installed'
type Caches = { ignored: Set<string>; pinned?: ReadonlySet<string> }
type ResourceProblem = (path: string, error: unknown) => void

export function collectLocal(
  directory: string,
  mode: Mode = 'source',
  user = false,
  caches?: Caches,
): SkillFile[] {
  return readLocalResources(directory, { mode, user, caches })
}

export function inspectLocalResources(
  directory: string,
  report: ResourceProblem,
): SkillFile[] {
  return readLocalResources(directory, { mode: 'source', report })
}

function readLocalResources(
  directory: string,
  {
    mode,
    user,
    caches,
    report,
  }: {
    mode: Mode
    user?: boolean
    caches?: Caches | undefined
    report?: ResourceProblem
  },
): SkillFile[] {
  const files: SkillFile[] = []
  let bytes = 0
  let limitReported = false

  const pinnedPaths =
    caches?.pinned &&
    new Set([...caches.pinned].map((path) => path.toLowerCase()))

  function read<T>(path: string, kind: ReadKind, action: () => T): T {
    try {
      return action()
    } catch (error) {
      if (mode !== 'source' || !isAccessDenied(error)) throw error

      throw new Error(readLookupMessage(path, kind), { cause: error })
    }
  }

  function visit(dir: string, prefix = '', parentScripts?: Set<string>) {
    const entries = read(dir, 'directory', () =>
      readdirSync(dir, { withFileTypes: true }),
    )

    if (report) {
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    }

    const scripts = new Set(
      caches
        ? entries
            .filter((entry) => entry.isFile() && entry.name.endsWith('.py'))
            .map((entry) => prefix + entry.name)
        : [],
    )

    const hasSource = (path: string) =>
      caches?.pinned?.has(path) ?? (parentScripts ?? scripts).has(path)

    const before = files.length
    const ignoredBefore = caches?.ignored.size ?? 0

    for (const entry of entries) {
      const path = prefix + entry.name

      if (mode === 'installed' && path === marker) continue

      const location = join(dir, entry.name)

      try {
        if (!isResourcePath(path) || path === marker || entry.name === '.git') {
          throw new UnsupportedSkillResource(
            `Invalid skill resource "${portablePath(path)}".`,
          )
        }

        if (entry.isDirectory()) {
          visit(
            location,
            path + '/',
            entry.name === pythonCacheDirectory ? scripts : undefined,
          )

          continue
        }

        const info = read(location, 'file', () => stat(location))

        if (!info?.isFile()) {
          throw new UnsupportedSkillResource(
            `Skill resource "${portablePath(path)}" must be a regular file. Links are unsupported.`,
          )
        }

        if (user && info.nlink > 1) {
          throw new HardLinkedResource(
            `Skill resource "${portablePath(location)}" has multiple hard links. Replace it with a standalone file.`,
          )
        }

        const generatedBytecode =
          caches &&
          info.nlink === 1 &&
          !pinnedPaths?.has(path.toLowerCase()) &&
          isPythonBytecode(path, hasSource)

        if (generatedBytecode) {
          caches.ignored.add(path)
          continue
        }

        if (files.length >= maxFiles || bytes + info.size > maxBytes) {
          if (!report) throw new SkillResourceLimit(skillLimitMessage)

          if (!limitReported) {
            report(directory, new SkillResourceLimit(skillLimitMessage))
          }

          limitReported = true
          continue
        }

        files.push({
          path,
          bytes: read(location, 'file', () => readFileSync(location)),
          ...(path === 'SKILL.md' ? { label: location } : {}),
          executable: process.platform !== 'win32' && (info.mode & 0o111) !== 0,
        })

        bytes += info.size
      } catch (error) {
        if (!report || isProgrammingError(error)) throw error

        report(location, error)
      }
    }

    if (mode === 'source' || !prefix || files.length !== before) return

    const emptyCache =
      caches &&
      parentScripts !== undefined &&
      [...parentScripts].some(hasSource) &&
      (entries.length === 0 || caches.ignored.size > ignoredBefore)

    if (emptyCache) {
      caches.ignored.add(prefix.slice(0, -1))
    } else if (entries.length === 0) {
      throw new UnsupportedSkillResource(
        `Unexpected empty skill directory "${portablePath(dir)}".`,
      )
    }
  }

  let entry

  try {
    entry = read(directory, 'directory', () => stat(directory))
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    const blocked = code === 'ENOTDIR' || code === 'ELOOP'

    if (mode !== 'source' || !blocked) throw error
  }

  if (!entry?.isDirectory()) {
    throw new Error(
      `Skill directory "${portablePath(directory)}" must be a real directory.`,
    )
  }

  visit(directory)

  return files
}

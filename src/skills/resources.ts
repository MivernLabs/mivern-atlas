import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import {
  type GithubSource,
  type GithubProgress,
  listGithubEntries,
  readGithubFile,
} from '../github/index.ts'
import {
  isAccessDenied,
  portablePath,
  readLookupMessage,
  stat,
  type ReadKind,
} from '../files/index.ts'
import { isResourcePath } from '../catalog/index.ts'
import {
  type SkillFile,
  maxFiles,
  maxBytes,
  skillLimitMessage,
} from './state/index.ts'
import { isPythonBytecode, pythonCacheDirectory } from './python-cache.ts'

export const marker = '.atlas-skill.json'

export class UnsupportedSkillResource extends Error {}

export class HardLinkedResource extends UnsupportedSkillResource {}

export function collectLocal(
  directory: string,
  mode: 'source' | 'adopt' | 'installed' = 'source',
  user = false,
  caches?: { ignored: Set<string>; pinned?: ReadonlySet<string> },
): SkillFile[] {
  const files: SkillFile[] = []
  let bytes = 0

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

      if (!isResourcePath(path) || path === marker || entry.name === '.git') {
        throw new UnsupportedSkillResource(
          `Invalid skill resource "${portablePath(path)}".`,
        )
      }

      const location = join(dir, entry.name)

      if (entry.isDirectory()) {
        visit(
          location,
          path + '/',
          entry.name === pythonCacheDirectory ? scripts : undefined,
        )

        continue
      }

      const info = read(location, 'file', () => stat(location))

      if (!info?.isFile())
        throw new UnsupportedSkillResource(
          `Skill resource "${portablePath(path)}" must be a regular file. Links are unsupported.`,
        )
      if (user && info.nlink > 1)
        throw new HardLinkedResource(
          `Skill resource "${portablePath(location)}" has multiple hard links. Replace it with a standalone file.`,
        )

      if (
        caches &&
        info.nlink === 1 &&
        !pinnedPaths?.has(path.toLowerCase()) &&
        isPythonBytecode(path, hasSource)
      ) {
        caches.ignored.add(path)
        continue
      }

      bytes += info.size

      if (files.length >= maxFiles || bytes > maxBytes)
        throw new UnsupportedSkillResource(skillLimitMessage)

      files.push({
        path,
        bytes: read(location, 'file', () => readFileSync(location)),
        executable: process.platform !== 'win32' && (info.mode & 0o111) !== 0,
      })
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

  if (!read(directory, 'directory', () => stat(directory))?.isDirectory())
    throw new Error(
      `Skill directory "${portablePath(directory)}" must be a real directory.`,
    )

  visit(directory)

  return files
}

export async function collectGithub(
  source: GithubSource,
  commit: string,
  directory: string,
  onProgress?: GithubProgress,
): Promise<SkillFile[]> {
  const files: SkillFile[] = []
  let bytes = 0

  async function visit(dir: string, prefix = '') {
    for (const entry of await listGithubEntries(
      source,
      commit,
      dir,
      undefined,
      onProgress,
    )) {
      const path = prefix + entry.name

      if (!isResourcePath(path) || path === marker || entry.name === '.git') {
        throw new Error(`Invalid GitHub skill resource "${path}".`)
      }

      const location = `${dir}/${entry.name}`

      if (entry.type === 'dir') await visit(location, path + '/')
      else if (entry.type === 'file') {
        if (files.length >= maxFiles) throw new Error(skillLimitMessage)

        const content = await readGithubFile(
          source,
          commit,
          location,
          undefined,
          onProgress,
        )

        bytes += content.length

        if (bytes > maxBytes) throw new Error(skillLimitMessage)

        files.push({ path, bytes: content, executable: false })
      } else {
        throw new Error(
          `GitHub skill resource "${path}" must be a regular file or directory. Links are unsupported.`,
        )
      }
    }
  }

  await visit(directory)

  return files
}

export function skillName(files: SkillFile[]): string {
  const root = files.find((file) => file.path === 'SKILL.md')

  if (!root) throw new Error('The skill directory is missing SKILL.md.')

  return declaredSkillName(root.bytes)
}

export function declaredSkillName(bytes: Uint8Array): string {
  const text = new TextDecoder('utf-8', { fatal: true })
    .decode(bytes)
    .replaceAll('\r\n', '\n')

  const frontmatter = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text)?.[1]

  if (frontmatter === undefined)
    throw new Error('SKILL.md must start with YAML frontmatter.')

  const value = Bun.YAML.parse(frontmatter)

  if (
    !value ||
    typeof value !== 'object' ||
    !('name' in value) ||
    !('description' in value) ||
    typeof value.name !== 'string' ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.name) ||
    value.name.length > 64 ||
    typeof value.description !== 'string' ||
    !value.description.trim()
  ) {
    throw new Error(
      'SKILL.md needs a lowercase skill name and a nonempty description.',
    )
  }

  return value.name
}

export function digest(files: SkillFile[]): string {
  if (
    files.length > maxFiles ||
    files.reduce((bytes, file) => bytes + file.bytes.length, 0) > maxBytes
  ) {
    throw new UnsupportedSkillResource(skillLimitMessage)
  }

  const paths = new Set<string>()
  const hash = createHash('sha256')

  for (const file of [...files].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  )) {
    if (paths.has(file.path.toLowerCase()))
      throw new UnsupportedSkillResource(
        `Skill has conflicting resource paths at "${file.path}".`,
      )

    paths.add(file.path.toLowerCase())

    hash.update(
      JSON.stringify([
        file.path,
        process.platform !== 'win32' && file.executable,
        file.bytes.length,
      ]) + '\n',
    )

    hash.update(file.bytes)
  }

  return hash.digest('hex')
}

// Without the bundle, the filtered checksum proves that every retained file,
// including each source used to classify a cache, belongs to the pin.
export function matchingCopy(
  target: string,
  sha256: string | undefined,
  mode: 'adopt' | 'installed',
  user: boolean,
  pinned?: () => ReadonlySet<string> | undefined,
  onMissingBundle?: () => void,
): Set<string> | undefined {
  if (!sha256 || !/^[a-f0-9]{64}$/.test(sha256)) return undefined

  const ignored = new Set<string>()

  const files = collectLocal(target, mode, user, { ignored })

  if (digest(files) === sha256) {
    const retained = new Set(files.map(({ path }) => path.toLowerCase()))

    if ([...ignored].every((path) => !retained.has(path.toLowerCase())))
      return ignored
  }

  if (ignored.size === 0) return undefined

  // A shipped cache path can look generated. Consult the bundle when it is
  // available. The full copy can also match when it ships bytecode.
  const paths = pinned?.()

  if (paths !== undefined) {
    ignored.clear()

    return digest(
      collectLocal(target, mode, user, { ignored, pinned: paths }),
    ) === sha256
      ? ignored
      : undefined
  }

  if (digest(collectLocal(target, mode, user)) === sha256) return new Set()

  if ([...ignored].some((path) => path.endsWith('.pyc'))) onMissingBundle?.()

  return undefined
}

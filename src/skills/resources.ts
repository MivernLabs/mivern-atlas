import { posix } from 'node:path'
import { createHash } from 'node:crypto'
import {
  type GithubSource,
  type GithubProgress,
  listGithubEntries,
  readGithubFile,
} from '../github/index.ts'
import { isResourcePath } from '../catalog/index.ts'
import {
  type SkillFile,
  maxFiles,
  maxBytes,
  skillLimitMessage,
} from './state/index.ts'
import {
  collectLocal,
  marker,
  SkillResourceLimit,
  UnsupportedSkillResource,
} from './local-resources.ts'

export {
  collectLocal,
  marker,
  inspectLocalResources,
  HardLinkedResource,
  UnsupportedSkillResource,
} from './local-resources.ts'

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

        const fullPath = posix.join(source.path ?? '', location)

        files.push({
          path,
          bytes: content,
          executable: false,
          ...(path === 'SKILL.md'
            ? {
                label: `${fullPath} in ${source.repo} at commit ${commit}`,
              }
            : {}),
        })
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

function orderedResources(files: SkillFile[]): SkillFile[] {
  const exceedsLimit =
    files.length > maxFiles ||
    files.reduce((bytes, file) => bytes + file.bytes.length, 0) > maxBytes

  if (exceedsLimit) {
    throw new SkillResourceLimit(skillLimitMessage)
  }

  return [...files].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  )
}

function checkResourcePaths(
  files: SkillFile[],
  report: (path: string, error: UnsupportedSkillResource) => void,
): void {
  const paths = new Set<string>()

  for (const file of files) {
    const key = file.path.toLowerCase()

    if (paths.has(key)) {
      report(
        file.path,
        new UnsupportedSkillResource(
          `Skill has conflicting resource paths at "${file.path}".`,
        ),
      )
    }

    paths.add(key)
  }
}

export function inspectSkillResourcePaths(
  files: SkillFile[],
  report: (path: string, error: UnsupportedSkillResource) => void,
): void {
  checkResourcePaths(orderedResources(files), report)
}

export function digest(files: SkillFile[]): string {
  const ordered = orderedResources(files)

  checkResourcePaths(ordered, (_path, error) => {
    throw error
  })

  const hash = createHash('sha256')

  for (const file of ordered) {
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
  onMismatch?: (files: SkillFile[]) => void,
): Set<string> | undefined {
  if (!sha256 || !/^[a-f0-9]{64}$/.test(sha256)) return undefined

  const ignored = new Set<string>()

  const files = collectLocal(target, mode, user, { ignored })

  if (digest(files) === sha256) {
    const retained = new Set(files.map(({ path }) => path.toLowerCase()))

    if ([...ignored].every((path) => !retained.has(path.toLowerCase())))
      return ignored
  }

  if (ignored.size === 0) {
    onMismatch?.(files)

    return undefined
  }

  // A shipped cache path can look generated. Consult the bundle when it is
  // available. The full copy can also match when it ships bytecode.
  const paths = pinned?.()

  if (paths !== undefined) {
    ignored.clear()

    const resources = collectLocal(target, mode, user, {
      ignored,
      pinned: paths,
    })

    if (digest(resources) === sha256) return ignored

    onMismatch?.(resources)

    return undefined
  }

  const all = collectLocal(target, mode, user)

  if (digest(all) === sha256) return new Set()

  onMismatch?.(all)
  onMismatch?.(files)

  if ([...ignored].some((path) => path.endsWith('.pyc'))) onMissingBundle?.()

  return undefined
}

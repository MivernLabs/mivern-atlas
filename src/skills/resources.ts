import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import {
  type GithubSource,
  type GithubProgress,
  listGithubEntries,
  readGithubFile,
} from '../github/index.ts'
import { portablePath, stat } from '../files/index.ts'
import { isResourcePath } from '../catalog/index.ts'
import {
  type SkillFile,
  maxFiles,
  maxBytes,
  skillLimitMessage,
} from './state/index.ts'

export const marker = '.atlas-skill.json'

export class UnsupportedSkillResource extends Error {}

export class HardLinkedResource extends UnsupportedSkillResource {}

export function collectLocal(
  directory: string,
  mode: 'source' | 'adopt' | 'installed' = 'source',
  user = false,
): SkillFile[] {
  const files: SkillFile[] = []
  let bytes = 0

  function visit(dir: string, prefix = '') {
    const entries = readdirSync(dir, { withFileTypes: true })

    if (prefix && mode !== 'source' && entries.length === 0) {
      throw new UnsupportedSkillResource(
        `Unexpected empty skill directory "${portablePath(dir)}".`,
      )
    }

    for (const entry of entries) {
      const path = prefix + entry.name

      if (mode === 'installed' && path === marker) continue

      if (!isResourcePath(path) || path === marker || entry.name === '.git') {
        throw new UnsupportedSkillResource(
          `Invalid skill resource "${portablePath(path)}".`,
        )
      }

      const location = join(dir, entry.name)

      if (entry.isDirectory()) visit(location, path + '/')
      else {
        const info = stat(location)

        if (!info?.isFile())
          throw new UnsupportedSkillResource(
            `Skill resource "${portablePath(path)}" must be a regular file. Links are unsupported.`,
          )
        if (user && info.nlink > 1)
          throw new HardLinkedResource(
            `Skill resource "${portablePath(location)}" has multiple hard links. Replace it with a standalone file.`,
          )

        bytes += info.size

        if (files.length >= maxFiles || bytes > maxBytes)
          throw new UnsupportedSkillResource(skillLimitMessage)

        files.push({
          path,
          bytes: readFileSync(location),
          executable: process.platform !== 'win32' && (info.mode & 0o111) !== 0,
        })
      }
    }
  }

  if (!stat(directory)?.isDirectory())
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

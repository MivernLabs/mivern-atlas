import { join } from 'node:path'
import { mkdirSync, lstatSync, writeFileSync } from 'node:fs'
import { type FileChange } from '../../files/index.ts'
import { isResourcePath } from '../../catalog/index.ts'
import {
  guidanceDigest,
  cacheIgnoreChange,
  cachedPackChange,
  type LockedPack,
  writeCachedPack,
  readCachedPack,
} from '../../lock/index.ts'
import {
  maxBytes,
  maxFiles,
  type Skill,
  type SkillFile,
  type SkillPin,
  type SkillSelection,
  selectionDigest,
  skillLimitMessage,
} from './records.ts'

// Base64 expansion, per-resource padding and JSON metadata.
const maxBundleBytes = Math.ceil(maxBytes / 3) * 4 + maxFiles * 8192

export function encodeBundle(
  skill: Skill,
  sha256: string,
  selection: SkillSelection,
): { pin: SkillPin; text: string } {
  const text = JSON.stringify(
    [...skill.files]
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
      .map(({ path, bytes, executable }) => [
        path,
        Buffer.from(bytes).toString('base64'),
        executable,
      ]),
  )

  const pin: SkillPin = {
    source: skill.source,
    ...(skill.revision === undefined ? {} : { revision: skill.revision }),
    sha256,
    cache: guidanceDigest(text),
    selection: selectionDigest(selection),
  }

  return { pin, text }
}

export function writeBundle(cache: string, pin: SkillPin, text: string): void {
  const info = lstatSync(cache, { throwIfNoEntry: false })

  if (info && !info.isDirectory())
    throw new Error('.atlas/skill-cache must be a real directory.')
  if (!info) mkdirSync(cache, { mode: 0o700 })

  const ignore = join(cache, '.gitignore')

  if (!lstatSync(ignore, { throwIfNoEntry: false }))
    writeFileSync(ignore, '*\n', { flag: 'wx' })

  writeCachedPack(cache, bundlePin(pin), text, maxBundleBytes)
}

export function bundleChanges(
  cache: string,
  pin: SkillPin,
  text: string,
): FileChange[] {
  return [
    cacheIgnoreChange(cache),
    cachedPackChange(cache, bundlePin(pin), text, maxBundleBytes),
  ].filter((change) => change !== undefined)
}

function bundlePin(pin: Pick<SkillPin, 'source' | 'cache'>): LockedPack {
  return { version: '1.0.0', source: pin.source, sha256: pin.cache }
}

export function readBundle(
  cache: string,
  pin: Pick<SkillPin, 'source' | 'revision' | 'cache'>,
): Skill | undefined {
  const data = readCachedPack(cache, bundlePin(pin), { limit: maxBundleBytes })

  if (data === undefined) return undefined

  const value: unknown = JSON.parse(data)

  if (!Array.isArray(value) || value.length > maxFiles)
    throw new Error('Invalid cached skill bundle.')

  const files: SkillFile[] = value.map((item: unknown) => {
    if (
      !Array.isArray(item) ||
      item.length !== 3 ||
      typeof item[0] !== 'string' ||
      !isResourcePath(item[0]) ||
      item[0] === '.atlas-skill.json' ||
      item[0].split('/').includes('.git') ||
      typeof item[1] !== 'string' ||
      typeof item[2] !== 'boolean'
    )
      throw new Error('Invalid cached skill resource.')

    return {
      path: item[0],
      bytes: Buffer.from(item[1], 'base64'),
      executable: item[2],
    }
  })

  if (files.reduce((bytes, file) => bytes + file.bytes.length, 0) > maxBytes)
    throw new Error(skillLimitMessage)

  return { source: pin.source, revision: pin.revision, files }
}

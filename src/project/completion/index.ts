import { join } from 'node:path'
import { type Lockfile } from '../../lock/index.ts'
import { bundledPackNames } from '../../catalog/index.ts'
import {
  localPackFiles,
  type Manifest,
  type Pin,
} from '../../manifest/index.ts'
import { type ProjectContext } from '../context.ts'
import { readLock } from '../lockfile.ts'
import { manifestLocation, readManifest } from '../manifest-file.ts'
import { guidanceRoute, sourceDirectory } from '../sources.ts'
import {
  bundledDescription,
  catalogCandidates,
  localPackMetadata,
  remoteCandidates,
  type Candidate,
} from './catalog.ts'

export type { Candidate }

export type ProjectCompletion =
  'add' | 'skill add' | 'remove' | 'update' | 'paths'

function selectionDescription(
  context: ProjectContext,
  manifest: Manifest,
  name: string,
  pin: Pin,
  lock: () => Lockfile | undefined,
): string | null | undefined {
  const version = typeof pin === 'string' ? pin : pin.version
  const [alias, pack] = name.split('/')

  if (!pack) return bundledDescription(name, version)

  const spec = manifest.sources?.[alias!]

  if (spec === undefined) return undefined

  const source = guidanceRoute(spec)

  if (typeof source !== 'string') {
    const request = `${name}@${version}`

    return remoteCandidates(context, lock(), alias!, source, request).find(
      ({ value }) => value === request,
    )?.description
  }

  const folder = join(sourceDirectory(context, manifest, source), pack)

  return localPackMetadata(folder, pack, version, localPackFiles(folder))
    ?.description
}

function selections(
  context: ProjectContext,
  manifest: Manifest,
  mode: 'remove' | 'update',
  prefix: string,
  path: string | undefined,
): Candidate[] {
  const groups =
    path !== undefined
      ? [manifest.scopes?.[path]?.packs ?? {}]
      : mode === 'update'
        ? [
            manifest.packs,
            ...Object.values(manifest.scopes ?? {}).map(({ packs }) => packs),
          ]
        : [manifest.packs]

  const selected = new Map<string, Candidate>()
  let read = false
  let lock: Lockfile | undefined

  const loadLock = () => {
    if (!read) {
      lock = readLock(context)
      read = true
    }

    return lock
  }

  for (const group of groups) {
    for (const [name, pin] of Object.entries(group)) {
      if (!name.startsWith(prefix) || selected.has(name)) continue

      selected.set(name, {
        value: name,
        description: selectionDescription(
          context,
          manifest,
          name,
          pin,
          loadLock,
        ),
      })
    }
  }

  return [...selected.values()]
}

export function projectCandidates(
  context: ProjectContext,
  mode: ProjectCompletion,
  prefix: string,
  path?: string,
): Candidate[] {
  const manifest = readManifest(context, manifestLocation(context))

  switch (mode) {
    case 'add':
    case 'skill add':
      return catalogCandidates(
        context,
        manifest,
        bundledPackNames,
        prefix,
        mode === 'skill add',
      )
    case 'paths':
      return Object.keys(manifest.scopes ?? {}).map((value) => ({
        value,
        description: 'Project scope',
      }))
    case 'remove':
    case 'update':
      return selections(context, manifest, mode, prefix, path)
  }
}

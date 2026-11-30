import { join } from 'node:path'
import { bundledPackNames } from '../../catalog/index.ts'
import { samePlace, stat } from '../../files/index.ts'
import { type Lockfile } from '../../lock/index.ts'
import {
  localPackFiles,
  type Manifest,
  type Pin,
} from '../../manifest/index.ts'
import { createProject, destination, type ProjectContext } from '../context.ts'
import { readLock } from '../lockfile.ts'
import { manifestLocation, readManifest } from '../manifest-file.ts'
import { guidanceRoute, sourceDirectory } from '../sources.ts'
import {
  bundledCandidates,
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

// Personal skill installs made from a project use the project's named
// sources. Bundled skill pins still come from the personal profile.
function personalSkillCandidates(
  context: ProjectContext,
  prefix: string,
): Candidate[] {
  const profileLocation = manifestLocation(context)

  const profile = stat(destination(context, profileLocation.path))
    ? readManifest(context, profileLocation)
    : undefined

  const candidates = profile
    ? bundledCandidates(profile, bundledPackNames, prefix, true)
    : bundledCandidates(
        { schema: 2, packs: {} },
        bundledPackNames,
        prefix,
        true,
      )

  const project = createProject(context.cwd)
  const fromHome = samePlace(context.cwd, context.root)
  const sources = fromHome ? context : project
  const location = fromHome ? profileLocation : manifestLocation(project)

  const manifest = fromHome
    ? profile
    : stat(destination(project, location.path))
      ? readManifest(project, location)
      : undefined

  if (manifest) {
    candidates.push(...catalogCandidates(sources, manifest, [], prefix, true))
  }

  return candidates
}

export function projectCandidates(
  context: ProjectContext,
  mode: ProjectCompletion,
  prefix: string,
  path?: string,
): Candidate[] {
  if (mode === 'skill add' && context.scope === 'user')
    return personalSkillCandidates(context, prefix)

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

export { ruleCandidates } from './rules.ts'

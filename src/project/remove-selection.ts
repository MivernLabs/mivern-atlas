import { type AtlasError } from '../errors/index.ts'
import {
  type LockedPack,
  type Lockfile,
  serializeLockfile,
} from '../lock/index.ts'
import { type Manifest } from '../manifest/index.ts'
import { mark, symbol, toned, type OutputPart } from '../output/index.ts'
import { type ProjectContext, scopedStep } from './context.ts'
import { targetHosts } from './host-targets.ts'
import { guidanceStatePaths, retirePackCache } from './lockfile.ts'
import { type ManifestLocation } from './manifest-file.ts'
import { publishWrites } from './publish/index.ts'
import { projectCounts, type ProjectReport } from './report.ts'
import { type RemovedPack } from './skill-failure.ts'

type Removal = {
  removed: RemovedPack
  retiredPack: LockedPack | undefined
  version: string
  status: OutputPart[]
}

export function removeSelection({
  manifest,
  lock,
  location,
  name,
  folder,
}: {
  manifest: Manifest
  lock: Lockfile | undefined
  location: ManifestLocation
  name: string
  folder?: string
}): Removal {
  const group = folder === undefined ? manifest : manifest.scopes?.[folder]
  const label = folder === undefined ? '' : ` from ${folder}`

  if (!group || !Object.hasOwn(group.packs, name)) {
    throw new Error(`Pack "${name}" is not selected${label}.`)
  }

  const pin = group.packs[name]!
  delete group.packs[name]

  if (group.disabled && Object.hasOwn(group.disabled, name)) {
    delete group.disabled[name]

    if (Object.keys(group.disabled).length === 0) delete group.disabled
  }

  const locked =
    folder === undefined ? lock?.packs : lock?.scopes?.[folder]?.packs

  const retiredPack =
    locked && Object.hasOwn(locked, name) ? locked[name] : undefined

  return {
    removed: { name, folder, manifest: location.label },
    retiredPack,
    version: typeof pin === 'string' ? pin : pin.version,
    status: [
      mark('verb', 'Removed'),
      ' ',
      mark('pack', name),
      ...(folder === undefined ? [] : [' from ', mark('path', folder)]),
    ],
  }
}

export function saveBlockedRemoval(
  context: ProjectContext,
  {
    location,
    manifest,
    lock,
    removal: { removed, retiredPack, status, version },
    changedPins,
  }: {
    location: ManifestLocation
    manifest: Manifest
    lock: Lockfile | undefined
    removal: Removal
    changedPins: readonly AtlasError[]
  },
): ProjectReport {
  const { name, folder } = removed
  const { lockPath, manifestPath } = guidanceStatePaths(context, location)

  // Keep the other lock entries as recorded. The resolved subset omits the
  // changed pins and cannot serve as the next lock or render their guidance.
  const locked =
    folder === undefined ? lock?.packs : lock?.scopes?.[folder]?.packs

  if (locked && retiredPack) delete locked[name]

  publishWrites(context, {
    location,
    stateIgnore: undefined,
    writes: [],
    receipts: {},
    legacy: undefined,
    sourced: [],
    manifestPath,
    lockPath,
    removeCached: retirePackCache(context, retiredPack, lock),
    manifestChanged: true,
    serialized: JSON.stringify(manifest, null, 2) + '\n',
    lockChanged: retiredPack !== undefined,
    nextLock: lock ? serializeLockfile(lock) : '',
  })

  return {
    counts: projectCounts(
      context.scope,
      manifest,
      context.scope === 'user' ? targetHosts(context, manifest) : [],
    ),
    lines: [toned('success', [...status, '.'])],
    failure: [
      toned('error', 'Changed local pins blocked guidance and skill sync.'),
      [
        '  ',
        symbol('next'),
        ' ',
        'Run every listed remove command before running the add commands, or restore the remaining pinned contents. Then run ',
        ...scopedStep(context, 'atlas sync'),
        '.',
      ],
      [
        '  ',
        symbol('next'),
        ' ',
        'To select ',
        mark('pack', name),
        ' again, run ',
        ...scopedStep(context, `atlas add ${name}@${version}`, folder),
        ' after the removes.',
      ],
      ...changedPins.flatMap((error) => [
        toned('error', [mark('verb', error.what)]),
        ...error.next.map((line) => [
          '  ',
          symbol('next'),
          ' ',
          ...(typeof line === 'string' ? [line] : line),
        ]),
      ]),
    ],
  }
}

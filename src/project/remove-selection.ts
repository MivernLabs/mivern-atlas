import { type AtlasError } from '../errors/index.ts'
import { allHosts } from '../hosts/index.ts'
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
import { type ProjectReport } from './report.ts'
import { type RemovedPack } from './skill-failure.ts'

type Removal = {
  removed: RemovedPack
  retiredPack: LockedPack | undefined
  status: OutputPart[]
}

export function removeSelection(
  manifest: Manifest,
  lock: Lockfile | undefined,
  location: ManifestLocation,
  { name, folder }: { name: string; folder?: string },
): Removal {
  const group = folder === undefined ? manifest : manifest.scopes?.[folder]
  const label = folder === undefined ? '' : ` from ${folder}`

  if (!group || !Object.hasOwn(group.packs, name))
    throw new Error(`Pack "${name}" is not selected${label}.`)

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
  location: ManifestLocation,
  manifest: Manifest,
  lock: Lockfile | undefined,
  { removed, retiredPack, status }: Removal,
  changedPins: readonly AtlasError[],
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
    counts: {
      packs:
        Object.keys(manifest.packs).length +
        Object.values(manifest.scopes ?? {}).reduce(
          (count, { packs }) => count + Object.keys(packs).length,
          0,
        ),
      hosts:
        context.scope === 'project'
          ? allHosts.length
          : targetHosts(context, manifest).filter(
              ({ userInstruction }) => userInstruction,
            ).length,
    },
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

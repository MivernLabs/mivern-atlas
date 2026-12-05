import { AtlasError } from '../errors/index.ts'
import {
  type Manifest,
  selectPack,
  type Selection,
  type PackGroups,
} from '../manifest/index.ts'
import { type Lockfile } from '../lock/index.ts'
import {
  type ProjectContext,
  label,
  scopeFlags,
  scopedStep,
} from './context.ts'
import { sourceRoot } from './sources.ts'

export function lockedPackNames(lock: Lockfile | undefined): string[] {
  return lock === undefined
    ? []
    : [
        ...Object.keys(lock.packs),
        ...Object.values(lock.scopes ?? {}).flatMap(({ packs }) =>
          Object.keys(packs),
        ),
      ]
}

export async function selectPinnedPack(
  context: ProjectContext,
  manifest: Manifest,
  name: string,
  options: {
    lock?: Lockfile
    folder?: string
    offline?: boolean
    beforeRemote?: () => Promise<void>
  } = {},
): Promise<Selection> {
  const { lock, folder, offline, beforeRemote } = options

  const pin = (
    folder === undefined ? manifest.packs : manifest.scopes?.[folder]?.packs
  )?.[name]

  if (pin === undefined) throw new Error(`Missing selection for "${name}".`)

  const lockedPacks =
    folder === undefined ? lock?.packs : lock?.scopes?.[folder]?.packs

  const locked =
    lockedPacks && Object.hasOwn(lockedPacks, name)
      ? lockedPacks[name]
      : undefined

  const current = await selectPack(
    sourceRoot(context, manifest),
    manifest.sources,
    name,
    pin,
    {
      locked,
      cache: context.cache,
      offline,
      flags: scopeFlags(context),
      onProgress: context.onProgress,
      beforeRemote,
    },
  ).catch((error: unknown) => {
    if (
      !(error instanceof AtlasError) ||
      error.code !== 'local-pack-changed' ||
      typeof pin === 'string'
    ) {
      throw error
    }

    throw new AtlasError(error.code, error.what, {
      next: [
        [
          'To accept the current contents, such as a UTF-8 resave, run ',
          ...scopedStep(context, `atlas remove ${name}`, folder),
          ', then ',
          ...scopedStep(context, `atlas add ${name}@${pin.version}`, folder),
          ". Removing clears the pack's disabled sections, and adding moves the pack to the end of the pack order.",
        ],
      ],
    })
  })

  if (
    locked?.version === current.lock.version &&
    locked.source === current.lock.source &&
    locked.commit === current.lock.commit &&
    locked.sha256 !== current.lock.sha256
  ) {
    throw new Error(
      `Checksum for ${name}@${current.lock.version} differs from ${label(context, context.lockfile)}${folder === undefined ? '' : ` for scope ${folder}`}. Restore the locked content.`,
    )
  }

  return current
}

export async function resolvePacks(
  context: ProjectContext,
  manifest: Manifest,
  options: {
    lock?: Lockfile
    offline?: boolean
    folder?: string
    overrides?: ReadonlyMap<string, Selection>
    beforeRemote?: () => Promise<void>
    onLocalPackChanged?: (error: AtlasError) => void
  },
): Promise<Record<string, Selection>> {
  const { folder, overrides, onLocalPackChanged } = options

  const packs =
    folder === undefined ? manifest.packs : manifest.scopes![folder]!.packs

  const result: [string, Selection][] = []

  for (const name of Object.keys(packs)) {
    try {
      const selection =
        overrides?.get(name) ??
        (await selectPinnedPack(context, manifest, name, options))

      result.push([name, selection])
    } catch (error) {
      if (
        !onLocalPackChanged ||
        !(error instanceof AtlasError) ||
        error.code !== 'local-pack-changed'
      ) {
        throw error
      }

      onLocalPackChanged(error)
    }
  }

  return Object.fromEntries(result)
}

export async function resolveSelections(
  context: ProjectContext,
  manifest: Manifest,
  lock: Lockfile | undefined,
  options: {
    offline?: boolean
    overrides?: ReadonlyMap<string, Selection>
    beforeRemote?: () => Promise<void>
    folder?: string
    verified?: ReadonlyMap<string | undefined, ReadonlyMap<string, Selection>>
    onLocalPackChanged?: (error: AtlasError) => void
  } = {},
): Promise<PackGroups<Selection>> {
  const {
    offline,
    overrides,
    folder,
    beforeRemote,
    onLocalPackChanged,
    verified,
  } = options

  const packs = await resolvePacks(context, manifest, {
    lock,
    offline,
    beforeRemote,
    onLocalPackChanged,
    overrides:
      verified?.get(undefined) ??
      (folder === undefined ? overrides : undefined),
  })

  const scopes: NonNullable<PackGroups<Selection>['scopes']> =
    Object.create(null)

  for (const path of Object.keys(manifest.scopes ?? {})) {
    scopes[path] = {
      packs: await resolvePacks(context, manifest, {
        lock,
        offline,
        beforeRemote,
        onLocalPackChanged,
        folder: path,
        overrides:
          verified?.get(path) ?? (folder === path ? overrides : undefined),
      }),
    }
  }

  return { packs, scopes }
}

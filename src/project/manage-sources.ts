import { checkGithubInterrupt, resolveGithubCommit } from '../github/index.ts'
import {
  AtlasError,
  errorMessage,
  isProgrammingError,
  suggest,
} from '../errors/index.ts'
import { replaceFile } from '../files/index.ts'
import {
  isSplitSource,
  selectPack,
  type Manifest,
  type Selection,
} from '../manifest/index.ts'
import { mark, toned, type OutputLine } from '../output/index.ts'
import {
  checkSourceSkillPins,
  skillSourceUses,
  type ReadSkillPaths,
} from '../skills/index.ts'
import {
  destination,
  scopedStep,
  scopeFlags,
  type ProjectContext,
} from './context.ts'
import { readLock } from './lockfile.ts'
import {
  manifestForWrite,
  manifestLocation,
  rawManifest,
} from './manifest-file.ts'
import { resolveSelections } from './selection.ts'
import { sourceRoot } from './sources.ts'
import {
  previewSkillPaths,
  requireAtlasState,
  validateState,
  withUpgradeLock,
} from './write-lock.ts'
import { writePlan } from './write-plan.ts'

export function listSources(context: ProjectContext) {
  validateState(context)
  const manifest = rawManifest(context, manifestLocation(context))

  return Object.entries(manifest.sources ?? {}).sort(([a], [b]) =>
    a.localeCompare(b),
  )
}

function sourceByAlias(
  context: ProjectContext,
  manifest: Manifest,
  alias: string,
) {
  const sources = manifest.sources ?? {}
  const source = Object.hasOwn(sources, alias) ? sources[alias] : undefined

  if (source === undefined)
    throw new AtlasError('unknown-source-alias', `Unknown source "${alias}".`, {
      suggestions: suggest(alias, Object.keys(sources)),
      next: [
        [
          'Run ',
          ...scopedStep(context, 'atlas source list'),
          ' to list aliases.',
        ],
      ],
    })

  return source
}

function sourcePackPins(manifest: Manifest, alias: string) {
  const prefix = `${alias}/`

  const groups = [
    { folder: undefined, packs: manifest.packs },
    ...Object.entries(manifest.scopes ?? {}).map(([folder, { packs }]) => ({
      folder,
      packs,
    })),
  ]

  return groups.flatMap(({ folder, packs }) =>
    Object.entries(packs).flatMap(([name, pin]) =>
      name.startsWith(prefix) ? [{ folder, name, pin }] : [],
    ),
  )
}

export function removeSource(
  context: ProjectContext,
  alias: string,
): Promise<OutputLine[]> {
  return withUpgradeLock(context, async () => {
    const location = manifestLocation(context)
    const manifest = rawManifest(context, location)
    sourceByAlias(context, manifest, alias)

    const packs = sourcePackPins(manifest, alias)

    const skills =
      skillSourceUses(context.cwd, context.scope, context.homeOverride).get(
        alias,
      ) ?? []

    const steps = [
      ...packs.map(({ name, folder }) =>
        scopedStep(context, `atlas remove ${name}`, folder),
      ),
      ...skills.map((name) =>
        scopedStep(context, `atlas skill remove ${name}`),
      ),
    ]

    if (steps.length)
      throw new AtlasError(
        'source-in-use',
        `Source "${alias}" still has selections.`,
        {
          why: 'Remove these selections before removing the source.',
          next: steps,
        },
      )

    const sources = { ...manifest.sources }
    delete sources[alias]

    replaceFile(
      destination(context, location.path),
      JSON.stringify({ ...manifest, sources }, null, 2) + '\n',
      () => validateState(context),
    )

    return [toned('success', [mark('verb', 'Removed'), ` source ${alias}.`])]
  })
}

export async function updateSource(
  context: ProjectContext,
  alias: string,
  options: { ref: string | undefined; dryRun: boolean | undefined },
): Promise<OutputLine[]> {
  requireAtlasState(context)

  const prepare = async (skillPaths: ReadSkillPaths) => {
    const location = manifestLocation(context)
    const manifest = manifestForWrite(context, location)
    const source = sourceByAlias(context, manifest, alias)

    if (typeof source === 'string' || isSplitSource(source)) {
      if (options.ref !== undefined)
        throw new AtlasError(
          'source-update-ref',
          'Local sources do not take --ref.',
        )

      return [
        toned('info', [
          `Source ${alias} reads a local catalog. Run `,
          ...scopedStep(context, 'atlas update'),
          ' to advance pack pins.',
        ]),
      ]
    }

    if (!options.ref)
      throw new AtlasError(
        'source-update-ref',
        'Pass --ref with a GitHub commit, tag or branch.',
      )

    const commit = await resolveGithubCommit(
      { ...source, ref: options.ref },
      undefined,
      (repository) =>
        context.onProgress?.([
          `Looking up the ${alias} source on ${repository}`,
        ]),
    )

    const candidate = { ...source, ref: commit }

    const next = {
      ...manifest,
      sources: { ...manifest.sources, [alias]: candidate },
    }

    const lock = readLock(context)
    const failures: string[] = []
    const verified = new Map<string | undefined, Map<string, Selection>>()

    for (const { name, folder, pin } of sourcePackPins(manifest, alias)) {
      const lockedPacks =
        folder === undefined ? lock?.packs : lock?.scopes?.[folder]?.packs

      const version = typeof pin === 'string' ? pin : pin.version
      const place = folder === undefined ? 'root' : `scope "${folder}"`

      try {
        // Fetch from the proposed commit, even if the existing cache has this version.
        const checked = await selectPack(
          sourceRoot(context, next),
          next.sources,
          name,
          pin,
          { onProgress: context.onProgress },
        )

        const locked = lockedPacks?.[name]

        if (
          locked?.version === version &&
          locked.sha256 !== checked.lock.sha256
        )
          throw new Error('Content differs from the guidance lock.')

        const group = verified.get(folder) ?? new Map<string, Selection>()
        group.set(name, checked)
        verified.set(folder, group)
      } catch (error) {
        checkGithubInterrupt()

        if (isProgrammingError(error)) throw error

        failures.push(
          `Pack ${name}@${version} (${place}). ${errorMessage(error)}`,
        )
      }
    }

    failures.push(
      ...(await checkSourceSkillPins(context.cwd, {
        scope: context.scope,
        home: context.homeOverride,
        flags: scopeFlags(context),
        onProgress: context.onProgress,
        alias,
        source: candidate,
      })),
    )

    if (failures.length)
      throw new AtlasError(
        'source-update-pins',
        `Cannot move source "${alias}" to ${commit}.`,
        {
          why: failures.join('\n  '),
          next: [
            'Keep the current commit reachable, or remove each affected selection before moving the source and add it back at the desired version.',
          ],
        },
      )

    const resolved = await resolveSelections(context, next, lock, { verified })

    const plan = writePlan(context, location, next, resolved, {
      writeManifest: true,
      dryRun: options.dryRun,
      skillPaths: skillPaths(),
    })

    if (!options.dryRun) plan.apply(context.beforeGuidanceRename)

    const lines =
      commit === source.ref
        ? toned('info', `Source ${alias} already points to ${commit}.`)
        : options.dryRun
          ? toned(
              'info',
              `Would move source ${alias} from ${source.ref} to ${commit}.`,
            )
          : toned('success', [
              mark('verb', 'Updated'),
              ` source ${alias} to ${commit}.`,
            ])

    return [lines, ...plan.messages]
  }

  return options.dryRun
    ? prepare(() => previewSkillPaths(context))
    : withUpgradeLock(context, prepare)
}

import { resolveGithubCommit } from '../github/index.ts'
import { AtlasError, suggest } from '../errors/index.ts'
import { readStateText, replaceFile, serializedText } from '../files/index.ts'
import {
  isSplitSource,
  type Manifest,
  type SourceSpec,
} from '../manifest/index.ts'
import { mark, toned, type OutputLine } from '../output/index.ts'
import { type ReadSkillPaths } from '../skills/index.ts'
import {
  createProject,
  destination,
  scopedStep,
  type ProjectContext,
} from './context.ts'
import { readLock } from './lockfile.ts'
import {
  manifestForWrite,
  manifestLocation,
  rawManifest,
} from './manifest-file.ts'
import { resolveSelections } from './selection.ts'
import {
  sourcePackPins,
  sourceSkills,
  verifySourcePins,
} from './source-pins.ts'
import {
  previewSkillPaths,
  requireAtlasState,
  validateState,
  withUpgradeLock,
} from './write-lock.ts'
import { writePlan } from './write-plan.ts'

export function listSources(context: ProjectContext): [string, SourceSpec][] {
  validateState(context)
  const manifest = rawManifest(context, manifestLocation(context))

  return Object.entries(manifest.sources ?? {}).sort(([a], [b]) => {
    if (a === b) return 0

    return a < b ? -1 : 1
  })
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

export function removeSource(
  context: ProjectContext,
  alias: string,
): Promise<OutputLine[]> {
  return withUpgradeLock(context, async () => {
    const location = manifestLocation(context)
    const manifest = rawManifest(context, location)
    sourceByAlias(context, manifest, alias)

    const packs = sourcePackPins(manifest, alias)

    const { local, personal } = sourceSkills(context, alias)
    const user = createProject(context.cwd, 'user', context.homeOverride)

    const steps = [
      ...packs.map(({ name, folder }) =>
        scopedStep(context, `atlas remove ${name}`, folder),
      ),
      ...local.selections.map(([name]) =>
        scopedStep(context, `atlas skill remove ${name}`),
      ),
      ...(personal?.selections ?? []).map(([name]) =>
        scopedStep(user, `atlas skill remove ${name}`),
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

    const { sources: original, ...manifestWithoutSources } = manifest
    const sources = { ...original }
    delete sources[alias]

    const next =
      Object.keys(sources).length > 0
        ? { ...manifest, sources }
        : manifestWithoutSources

    const path = destination(context, location.path)

    const text = serializedText(
      JSON.stringify(next, null, 2) + '\n',
      readStateText(path),
    )

    replaceFile(path, text, () => validateState(context))

    return [toned('success', [mark('verb', 'Removed'), ` source ${alias}.`])]
  })
}

export async function updateSource(
  context: ProjectContext,
  alias: string,
  options: { ref: string | undefined; dryRun: boolean | undefined },
): Promise<OutputLine[]> {
  requireAtlasState(context)

  const location = manifestLocation(context)
  const source = sourceByAlias(context, rawManifest(context, location), alias)

  if (typeof source === 'string' || isSplitSource(source)) {
    if (options.ref !== undefined)
      throw new AtlasError(
        'source-update-local-ref',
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

  const commit =
    options.ref === source.ref
      ? source.ref
      : await resolveGithubCommit(
          { ...source, ref: options.ref },
          undefined,
          (repository) =>
            context.onProgress?.([
              `Looking up the ${alias} source on ${repository}`,
            ]),
        )

  if (commit === source.ref)
    return [toned('info', `Source ${alias} already points to ${commit}.`)]

  const candidate = { ...source, ref: commit }

  const prepare = async (skillPaths: ReadSkillPaths) => {
    const currentLocation = manifestLocation(context)
    const manifest = manifestForWrite(context, currentLocation)
    const current = sourceByAlias(context, manifest, alias)

    if (
      currentLocation.path !== location.path ||
      typeof current === 'string' ||
      isSplitSource(current) ||
      current.repo !== source.repo ||
      current.path !== source.path ||
      current.ref !== source.ref
    )
      throw new AtlasError(
        'source-update-stale',
        `Source "${alias}" changed while resolving the ref. Rerun atlas source update.`,
      )

    const next = {
      ...manifest,
      sources: { ...manifest.sources, [alias]: candidate },
    }

    const { overrides, skillLock } = await verifySourcePins(
      context,
      next,
      alias,
      candidate,
    )

    const resolved = await resolveSelections(context, next, readLock(context), {
      overrides,
    })

    const plan = writePlan(context, location, next, resolved, {
      writeManifest: true,
      dryRun: options.dryRun,
      skillPaths: skillPaths(),
      skillLock,
    })

    if (!options.dryRun) plan.apply(context.beforeGuidanceRename)

    const status = options.dryRun
      ? toned(
          'info',
          `Would move source ${alias} from ${source.ref} to ${commit}.`,
        )
      : toned('success', [
          mark('verb', 'Updated'),
          ` source ${alias} to ${commit}.`,
        ])

    return [status, ...plan.messages]
  }

  return options.dryRun
    ? prepare(() => previewSkillPaths(context))
    : withUpgradeLock(context, prepare)
}

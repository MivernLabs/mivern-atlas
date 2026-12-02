import { resolve } from 'node:path'
import { AtlasError, suggest } from '../errors/index.ts'
import { portablePath } from '../files/index.ts'
import { GithubRateLimitError } from '../github/index.ts'
import { scopedCommandParts } from '../output/index.ts'
import { type SourcePaths, sourceStat } from './sources.ts'
import { localPackFolders } from './pack-files.ts'

// The refusals of selectPack for a source or pack it cannot find, with the
// suggestions that go with them. A missing pack is named source/pack, and
// `known` holds the qualified names the lock records, such as team/review.
type MissingPack = {
  readonly name: string
  readonly alias: string
  readonly packName: string
  readonly known: readonly string[]
}

export function unknownSourceError(
  alias: string,
  sources: SourcePaths | undefined,
  flags: string | undefined,
): AtlasError {
  return new AtlasError('unknown-source', `Unknown pack source "${alias}".`, {
    diagnosticMessage: `Unknown pack source "${alias}". Configure it in atlas.json sources.`,
    why: 'atlas.json has no source with that alias.',
    next: [
      [
        'Run ',
        ...scopedCommandParts(
          `atlas source add ${alias} <path-or-repo>`,
          flags,
        ),
        ' to register it.',
      ],
    ],
    suggestions: suggest(alias, Object.keys(sources ?? {})),
  })
}

export function missingLocalPackError(
  pack: MissingPack,
  source: string,
  directory: string,
): AtlasError {
  const { name, alias, packName } = pack
  const next = `Check sources.${alias} ("${portablePath(source)}") in atlas.json and ensure it contains a "${packName}" directory.`
  const folders = suggestedFolders(resolve(directory, '..'))

  return new AtlasError(
    'unknown-local-pack',
    `Cannot find a directory for local pack "${name}".`,
    {
      suggestions: packAlternatives(pack, folders),
      next: [next],
      diagnosticMessage: `Cannot find a directory for local pack "${name}". ${next}`,
    },
  )
}

// What to throw when listing the versions of a GitHub pack fails.
export function versionListingError(
  error: unknown,
  pack: MissingPack,
): unknown {
  if (error instanceof GithubRateLimitError)
    return error.forOperation(`list ${pack.name} versions`)

  if (
    !(error instanceof AtlasError) ||
    error.code !== 'github-directory-missing'
  )
    return error

  return new AtlasError(error.code, error.what, {
    next: error.next,
    suggestions: packAlternatives(pack),
  })
}

function packAlternatives(
  { alias, packName, known }: MissingPack,
  folders: readonly string[] = [],
): string[] {
  const prefix = `${alias}/`

  const recorded = known
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length))

  return suggest(packName, [...folders, ...recorded]).map(
    (candidate) => prefix + candidate,
  )
}

// Suggestions only help the refusal, so a catalog Atlas cannot list gives
// none, and the caller keeps its own diagnostic instead of the listing error.
function suggestedFolders(catalog: string): string[] {
  try {
    if (!sourceStat(catalog)?.isDirectory()) return []

    return localPackFolders(catalog)
  } catch {
    return []
  }
}

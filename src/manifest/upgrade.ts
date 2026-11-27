import { isAbsolute, relative, resolve } from 'node:path'
import {
  anchorRoute,
  leavesAnchor,
  portablePath,
  pathValue,
  samePlace,
  type PathValue,
} from '../files/index.ts'
import { sha256 } from '../guidance/index.ts'
import { manifestSchema, type Manifest } from './parse.ts'
import { storedRoute } from './sources.ts'

// A schema 1 personal manifest may hold absolute sources. Earlier versions read
// them as routes relative to the home as written, and schema 2 stores them as
// routes too.
export function manifestRoutes(
  manifest: Manifest,
  root: string,
  user: boolean,
): Manifest {
  if (!user || !manifest.sources) return manifest

  const sources = { ...manifest.sources }

  for (const [alias, source] of Object.entries(sources)) {
    if (typeof source !== 'string' || !isAbsolute(source)) continue

    sources[alias] =
      manifest.schema === 1
        ? portablePath(relative(root, source)) || '.'
        : storedRoute(anchorRoute(pathValue(root), source))
  }

  return { ...manifest, sources }
}

// The generated name for a source at this route. When another source already
// holds that name, hash the route with a counter until the name is free.
export function generatedAlias(
  route: string,
  taken: (name: string) => boolean,
): string {
  for (let counter = 0; ; counter++) {
    const name = `local-${sha256(counter === 0 ? route : `${route}\n${counter}`).slice(0, 12)}`

    if (!taken(name)) return name
  }
}

// Upgrading atlas.json to schema 2 keeps each source whose route leaves the
// root naming the folder its users read under schema 1: guidance pins read it
// from the root as written, skills from the root's resolved path. A source both
// read from different folders becomes a split source: its skills keep the
// original route, which schema 2 reads from the resolved root as skills always
// did, and its guidance gets the route to the folder guidance read. An absolute
// schema 1 source has one reading.
export function planUpgrade(
  anchor: PathValue,
  raw: Manifest,
  previous: Manifest,
  skillUses: () => ReadonlyMap<string, readonly string[]>,
) {
  if (previous.schema !== 1) return { previous, manifest: previous }

  const sources =
    previous.sources === undefined ? undefined : { ...previous.sources }

  let uses: ReadonlyMap<string, readonly string[]> | undefined

  for (const [alias, route] of Object.entries(sources ?? {})) {
    if (typeof route !== 'string') continue

    const written = raw.sources?.[alias]

    if (typeof written === 'string' && isAbsolute(written)) {
      sources![alias] = storedRoute(anchorRoute(anchor, written))
      continue
    }

    if (!leavesAnchor(route)) continue

    const guidance = resolve(anchor.written, route)
    const skill = resolve(anchor.resolved, route)

    if (samePlace(guidance, skill)) continue

    const pinned = isPinned(previous, alias)
    uses ??= skillUses()
    const used = (uses.get(alias)?.length ?? 0) > 0

    if (pinned && used)
      sources![alias] = {
        guidance: storedRoute(anchorRoute(anchor, guidance)),
        skills: route,
      }
    else if (pinned || !used)
      sources![alias] = storedRoute(anchorRoute(anchor, guidance))
  }

  const manifest = {
    ...previous,
    schema: manifestSchema,
    ...(sources === undefined ? {} : { sources }),
  } satisfies Manifest

  return { previous, manifest }
}

function isPinned(manifest: Manifest, alias: string) {
  return [
    manifest.packs,
    ...Object.values(manifest.scopes ?? {}).map(({ packs }) => packs),
  ].some((group) =>
    Object.keys(group).some((name) => name.startsWith(`${alias}/`)),
  )
}

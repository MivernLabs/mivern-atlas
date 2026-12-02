import { mark, toned, type OutputLine } from '../output/index.ts'
import {
  locateDirectPack,
  generatedAlias,
  type Manifest,
} from '../manifest/index.ts'
import { unprintablePathReason, pathValue } from '../files/index.ts'
import { type ProjectContext, pathFlag, scopeFlags } from './context.ts'
import { duplicateSource, guidanceRoute } from './sources.ts'

export function directPackRequest(
  context: ProjectContext,
  manifest: Manifest,
  request: string,
): { manifest: Manifest; name: string; version: string } {
  const direct = locateDirectPack(pathValue(context.root), request, context.cwd)
  const sources = { ...manifest.sources }

  // An upgrade can leave a generated alias on a different route.
  const alias = generatedAlias(
    direct.path,
    (name) => Object.hasOwn(sources, name) && sources[name] !== direct.path,
  )

  sources[alias] = direct.path

  return {
    manifest: { ...manifest, sources },
    name: `${alias}/${direct.descriptor.name}`,
    version: direct.descriptor.version,
  }
}

export function packSourceWarnings(
  context: ProjectContext,
  manifest: Manifest,
  directPacks: ReadonlySet<string>,
  platform: NodeJS.Platform = process.platform,
): OutputLine[] {
  if (directPacks.size === 0) return []

  const warnings: OutputLine[] = []
  const selected = new Map<string, (string | undefined)[]>()

  for (const [scope, packs] of [
    [undefined, manifest.packs] as const,
    ...Object.entries(manifest.scopes ?? {}).map(
      ([scope, { packs }]) => [scope, packs] as const,
    ),
  ]) {
    for (const name of Object.keys(packs)) {
      const scopes = selected.get(name) ?? []
      scopes.push(scope)
      selected.set(name, scopes)
    }
  }

  for (const name of directPacks) {
    const [alias, pack] = name.split('/')

    if (!alias || !pack) continue

    const source = manifest.sources?.[alias]

    if (source === undefined) continue

    const route = guidanceRoute(source)

    if (typeof route !== 'string') continue

    const twin = duplicateSource(manifest, alias, route, pack)

    if (twin !== undefined)
      warnings.push(
        duplicateWarning(context, {
          keep: alias,
          twin,
          pack,
          scopes: selected.get(`${twin}/${pack}`) ?? [],
          platform,
        }),
      )
  }

  return warnings
}

function duplicateWarning(
  context: ProjectContext,
  {
    keep,
    twin,
    pack,
    scopes,
    platform,
  }: {
    keep: string
    twin: string
    pack: string
    scopes: readonly (string | undefined)[]
    platform: NodeJS.Platform
  },
): OutputLine {
  const key = `${twin}/${pack}`
  const flags = scopeFlags(context, platform)

  const paths = scopes.map((scope) =>
    scope === undefined ? '' : pathFlag(scope, platform),
  )

  const printable =
    flags !== undefined && paths.every((path) => path !== undefined)

  return toned('warning', [
    'Pack ',
    mark('pack', pack),
    ` is now selected from both ${twin} and ${keep}, which name the same folder. `,
    ...(printable
      ? [
          'Run ',
          ...paths.flatMap((path, index) => [
            index === 0 ? '' : ' and ',
            mark('command', `atlas remove ${key}${path}${flags}`),
          ]),
          ' to keep only the new source.',
        ]
      : [
          `Remove ${key} to keep only the new source. ${unprintablePathReason(platform)}`,
        ]),
  ])
}

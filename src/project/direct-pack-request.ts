import { mark, toned, type OutputLine } from '../output/index.ts'
import {
  locateDirectPack,
  generatedAlias,
  type Manifest,
} from '../manifest/index.ts'
import {
  lineBreakReason,
  pathValue,
  samePlace,
  shellWord,
} from '../files/index.ts'
import { type ProjectContext, scopeFlags } from './context.ts'
import {
  duplicateSource,
  generated,
  guidanceRoute,
  sourceDirectory,
} from './sources.ts'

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
  {
    pending,
    folder,
    direct,
  }: {
    pending: ReadonlySet<string>
    folder: string | undefined
    direct: boolean
  },
): OutputLine[] {
  const warnings: OutputLine[] = []
  const sources = Object.entries(manifest.sources ?? {})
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

  for (const name of pending) {
    const [alias, pack] = name.split('/')

    if (!alias || !pack) continue

    const source = sources.find(([key]) => key === alias)?.[1]

    if (source === undefined) continue

    const route = guidanceRoute(source)

    if (typeof route !== 'string') continue

    if (pending.size === 1) {
      if (!direct) continue

      const twin = duplicateSource(manifest, alias, route, pack)

      if (twin !== undefined)
        warnings.push(
          duplicateWarning(context, {
            keep: alias,
            twin,
            pack,
            scopes: selected.get(`${twin}/${pack}`) ?? [],
          }),
        )

      continue
    }

    const directory = sourceDirectory(context, manifest, route)

    for (const [twin, twinSource] of sources) {
      if (twin === alias) continue

      const key = `${twin}/${pack}`
      const scopes = selected.get(key) ?? []

      if (pending.has(key)) {
        // Keep the descriptor alias when both forms were requested together.
        const preferTwin =
          generated.test(alias) === generated.test(twin)
            ? twin < alias
            : generated.test(twin)

        if (preferTwin) continue
      } else if (scopes.length === 0) continue

      const twinRoute = guidanceRoute(twinSource)

      if (
        typeof twinRoute !== 'string' ||
        !samePlace(directory, sourceDirectory(context, manifest, twinRoute))
      )
        continue

      warnings.push(
        duplicateWarning(context, {
          keep: alias,
          twin,
          pack,
          scopes: pending.has(key) ? [...new Set([...scopes, folder])] : scopes,
        }),
      )
    }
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
  }: {
    keep: string
    twin: string
    pack: string
    scopes: readonly (string | undefined)[]
  },
): OutputLine {
  const key = `${twin}/${pack}`
  const flags = scopeFlags(context)

  const paths = scopes.map((scope) => {
    if (scope === undefined) return ''

    const word = shellWord(scope)

    return word === undefined ? undefined : ` --path ${word}`
  })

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
      : [`Remove ${key} to keep only the new source. ${lineBreakReason}`]),
  ])
}

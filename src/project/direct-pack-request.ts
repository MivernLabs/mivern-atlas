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
import { duplicateSource, guidanceRoute, sourceDirectory } from './sources.ts'

export function directPackRequest(
  context: ProjectContext,
  manifest: Manifest,
  {
    request,
    pending,
    folder,
  }: {
    request: string
    pending: ReadonlySet<string>
    folder: string | undefined
  },
): {
  manifest: Manifest
  name: string
  version: string
  warning: OutputLine | undefined
} {
  let duplicate: OutputLine | undefined

  const direct = locateDirectPack(pathValue(context.root), request, context.cwd)

  const sources = { ...manifest.sources }

  // The route's hash names the source. An upgrade can leave that name on a
  // source with another route, so hash with a counter until the name is free.
  const alias = generatedAlias(
    direct.path,
    (name) => Object.hasOwn(sources, name) && sources[name] !== direct.path,
  )

  const twin =
    duplicateSource(manifest, alias, direct.path, direct.descriptor.name) ??
    Object.entries(sources).find(([name, source]) => {
      if (name === alias || !pending.has(`${name}/${direct.descriptor.name}`))
        return false

      const route = guidanceRoute(source)

      return (
        typeof route === 'string' &&
        samePlace(
          sourceDirectory(context, manifest, route),
          sourceDirectory(context, manifest, direct.path),
        )
      )
    })?.[0]

  if (twin !== undefined) {
    // Point at each scope that holds the old selection, which may differ from this one.
    const key = `${twin}/${direct.descriptor.name}`

    const flags = scopeFlags(context)

    const paths = [
      ...(Object.hasOwn(manifest.packs, key) ? [''] : []),
      ...Object.entries(manifest.scopes ?? {})
        .filter(([, { packs }]) => Object.hasOwn(packs, key))
        .map(([folder]) => {
          const word = shellWord(folder)

          return word === undefined ? undefined : ` --path ${word}`
        }),
    ]

    if (pending.has(key)) {
      const word = folder === undefined ? '' : shellWord(folder)

      paths.push(
        folder === undefined
          ? ''
          : word === undefined
            ? undefined
            : ` --path ${word}`,
      )
    }

    const printable =
      flags !== undefined && paths.every((path) => path !== undefined)

    duplicate = toned('warning', [
      'Pack ',
      mark('pack', direct.descriptor.name),
      ` is now selected from both ${twin} and ${alias}, which name the same folder. `,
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

  sources[alias] = direct.path

  return {
    manifest: { ...manifest, sources },
    warning: duplicate,
    name: `${alias}/${direct.descriptor.name}`,
    version: direct.descriptor.version,
  }
}

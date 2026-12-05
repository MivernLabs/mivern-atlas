import {
  packToggles,
  renderedSections,
  rootRules,
  scopeRules,
} from '../guidance/index.ts'
import {
  isSplitSource,
  type Manifest,
  type Selection,
} from '../manifest/index.ts'
import { type Lockfile } from '../lock/index.ts'
import { type ProjectContext, resolveRulePacks } from '../project/index.ts'
import { type ExplainedPack, type ExplainResult } from './types.ts'

function packSource(
  name: string,
  { lock }: Selection,
  sources: Manifest['sources'],
): ExplainedPack['source'] {
  if (lock.source === 'atlas') return { kind: 'bundled' }

  const alias = name.slice(0, name.indexOf('/'))
  const spec = sources?.[alias]
  const source = spec && isSplitSource(spec) ? spec.guidance : spec

  if (typeof source === 'string') return { kind: 'local', alias, path: source }

  if (!source || !lock.commit) {
    throw new Error(`Missing resolved source for "${name}".`)
  }

  const repository = source.repo
    .replace(/^https:\/\/github\.com\//, '')
    .replace(/\.git$/, '')

  return {
    kind: 'github',
    alias,
    repository,
    path: source.path ?? '',
    commit: lock.commit,
  }
}

export async function explainGroups(
  context: ProjectContext,
  manifest: Manifest,
  lock: Lockfile | undefined,
  scopes: readonly string[],
): Promise<ExplainResult['groups']> {
  const groups: ExplainResult['groups'][number][] = []

  for (const folder of [undefined, ...scopes]) {
    const selection =
      folder === undefined ? manifest : manifest.scopes?.[folder]

    if (!selection) throw new Error(`Missing configured scope "${folder}".`)

    const packs = await resolveRulePacks(context, manifest, { lock, folder })

    const rules =
      folder === undefined
        ? rootRules(context.root, context.scope)
        : scopeRules(context.root, folder, Object.keys(manifest.scopes ?? {}))

    groups.push({
      folder: folder ?? null,
      rules: rules.map(({ file }) => file),
      packs: Object.entries(packs).map(([name, resolved]) => {
        const toggles = packToggles(
          resolved.pack.markdown,
          selection.disabled?.[name] ?? [],
        )

        const { sections } = renderedSections(toggles)

        return {
          name,
          version: resolved.pack.version,
          source: packSource(name, resolved, manifest.sources),
          sections: sections.map(({ heading, occurrence, enabled }) => ({
            heading,
            ...(occurrence === undefined ? {} : { occurrence }),
            enabled,
          })),
        }
      }),
    })
  }

  return groups
}

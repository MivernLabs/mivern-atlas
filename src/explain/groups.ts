import {
  packToggles,
  renderedSections,
  rootRules,
  scopeRules,
} from '../guidance/index.ts'
import { type Manifest, type Selection } from '../manifest/index.ts'
import { type Lockfile } from '../lock/index.ts'
import { type ProjectContext, resolveRulePacks } from '../project/index.ts'
import { type ExplainedPack, type ExplainResult } from './types.ts'

function packSource(
  name: string,
  { lock }: Selection,
): ExplainedPack['source'] {
  if (lock.source === 'atlas') return { kind: 'bundled' }

  const alias = name.split('/', 1)[0]!

  if (lock.commit === undefined)
    return { kind: 'local', alias, path: lock.source.slice('path:'.length) }

  const [, repository = '', ...segments] = lock.source.split(':')
  const path = segments.join(':')

  return { kind: 'github', alias, repository, path, commit: lock.commit }
}

export async function explainGroups(
  context: ProjectContext,
  manifest: Manifest,
  lock: Lockfile | undefined,
  scopes: readonly string[],
): Promise<ExplainResult['groups']> {
  const groups: ExplainResult['groups'] = []

  for (const folder of [undefined, ...scopes]) {
    const selection =
      folder === undefined ? manifest : manifest.scopes![folder]!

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
          source: packSource(name, resolved),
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

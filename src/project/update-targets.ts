import { bundledPackNames } from '../catalog/index.ts'
import { AtlasError, suggest } from '../errors/index.ts'
import { shellWord } from '../files/index.ts'
import { type Manifest } from '../manifest/index.ts'
import { mark } from '../output/index.ts'
import { scopeFlags, type ProjectContext } from './context.ts'
import { scopeDirectory } from './scopes/index.ts'

export type UpdateTarget = { name: string; folder: string | undefined }

export function updateTargets(
  context: ProjectContext,
  manifest: Manifest,
  names: readonly string[],
  folder: string | undefined,
): UpdateTarget[] {
  const scopes = manifest.scopes ?? {}

  if (folder !== undefined) {
    scopeDirectory(context, folder, Object.keys(scopes))

    if (!Object.hasOwn(scopes, folder))
      throw new AtlasError('unknown-scope', `Unknown scope "${folder}".`, {
        suggestions: suggest(folder, Object.keys(scopes)),
        next: [
          ['Run ', mark('command', 'atlas scope list'), ' to list scopes.'],
        ],
      })
  }

  const targets: UpdateTarget[] = [
    ...Object.keys(manifest.packs).map((name) => ({ name, folder: undefined })),
    ...Object.entries(scopes).flatMap(([folder, { packs }]) =>
      Object.keys(packs).map((name) => ({ name, folder })),
    ),
  ].filter((target) => folder === undefined || folder === target.folder)

  const selected = new Set(targets.map(({ name }) => name))
  const scope = scopeFlags(context)
  const path = folder === undefined ? '' : shellWord(folder)

  const preview =
    scope === undefined || path === undefined
      ? 'Run atlas update --dry-run with the same scope options to list pins.'
      : [
          'Run ',
          mark(
            'command',
            `atlas update --dry-run${scope}${folder === undefined ? '' : ` --path ${path}`}`,
          ),
          ' to list pins.',
        ]

  for (const name of names) {
    if (!selected.has(name))
      throw new AtlasError(
        'unselected-pack',
        `Pack "${name}" is not selected.`,
        {
          why:
            folder === undefined
              ? 'The selected profile has no pin for this pack.'
              : `Scope "${folder}" has no pin for this pack.`,
          suggestions: suggest(
            name,
            [...selected, ...bundledPackNames],
            selected,
          ),
          next: [preview],
        },
      )
  }

  return names.length === 0
    ? targets
    : targets.filter(({ name }) => names.includes(name))
}

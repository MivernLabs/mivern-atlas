import { join } from 'node:path'
import { bundledPackNames } from '../catalog/index.ts'
import { AtlasError, suggest } from '../errors/index.ts'
import { shellWord } from '../files/index.ts'
import {
  type Manifest,
  isSourceAlias,
  latestPackVersion,
  localPackFiles,
  sourceStat,
} from '../manifest/index.ts'
import { type Lockfile } from '../lock/index.ts'
import { mark } from '../output/index.ts'
import { scopeFlags, type ProjectContext } from './context.ts'
import {
  scopeDirectory,
  unknownScopeError,
  validateScopeSpelling,
} from './scopes/index.ts'
import { lockedPackNames } from './selection.ts'
import { guidanceRoute, sourceDirectory } from './sources.ts'

export type UpdateTarget = { name: string; folder: string | undefined }

export function updateTargets(
  context: ProjectContext,
  manifest: Manifest,
  {
    names,
    folder,
    label,
    lock,
  }: {
    names: readonly string[]
    folder: string | undefined
    label: string
    lock: Lockfile | undefined
  },
): UpdateTarget[] {
  const scopes = manifest.scopes ?? {}

  if (folder !== undefined) {
    const configured = Object.keys(scopes)
    validateScopeSpelling(folder, configured)

    if (!Object.hasOwn(scopes, folder))
      throw unknownScopeError(folder, configured)

    scopeDirectory(context, folder, configured)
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

  const flags =
    scope === undefined || path === undefined
      ? undefined
      : `${scope}${folder === undefined ? '' : ` --path ${path}`}`

  const preview =
    flags === undefined
      ? 'Run atlas update --dry-run with the same scope options to list pins.'
      : [
          'Run ',
          mark('command', `atlas update --dry-run${flags}`),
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
              ? `${label} has no pin for this pack${context.scope === 'project' ? ' in the root or any scope' : ''}.`
              : `${label} has no pin for this pack in scope "${folder}".`,
          suggestions: suggest(name, selected),
          next:
            knownPack(context, manifest, lock, name) && flags !== undefined
              ? [
                  [
                    'Run ',
                    mark('command', `atlas add ${name}${flags}`),
                    ' to select it.',
                  ],
                  preview,
                ]
              : [preview],
        },
      )
  }

  return names.length === 0
    ? targets
    : targets.filter(({ name }) => names.includes(name))
}

function knownPack(
  context: ProjectContext,
  manifest: Manifest,
  lock: Lockfile | undefined,
  name: string,
): boolean {
  if (bundledPackNames.includes(name)) return true

  const [alias, pack, extra] = name.split('/')

  if (
    !alias ||
    !pack ||
    extra !== undefined ||
    !isSourceAlias(alias) ||
    !isSourceAlias(pack)
  )
    return false

  const source = manifest.sources?.[alias]

  if (!source || !Object.hasOwn(manifest.sources ?? {}, alias)) return false

  const route = guidanceRoute(source)

  if (typeof route !== 'string') return lockedPackNames(lock).includes(name)

  const directory = join(sourceDirectory(context, manifest, route), pack)

  return (
    sourceStat(directory)?.isDirectory() === true &&
    latestPackVersion(localPackFiles(directory)) !== undefined
  )
}

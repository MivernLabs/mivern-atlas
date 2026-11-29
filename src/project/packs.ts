import { mark, toned, type OutputLine } from '../output/index.ts'
import {
  locateDirectPack,
  generatedAlias,
  packRequest,
  selectPack,
} from '../manifest/index.ts'
import { lineBreakReason, pathValue, shellWord } from '../files/index.ts'
import { type ProjectContext, scopeFlags } from './context.ts'
import { withUpgradeLock } from './write-lock.ts'
import { manifestLocation, manifestForWrite } from './manifest-file.ts'
import { readLock } from './lockfile.ts'
import { validateProjectScope, scopeDirectory } from './scopes/index.ts'
import { duplicateSource, sourceRoot } from './sources.ts'
import {
  lockedPackNames,
  selectPinnedPack,
  resolveSelections,
} from './selection.ts'
import { write } from './write-plan.ts'
import { type ProjectReport } from './report.ts'
import { reconcileProject } from './sync.ts'
import { packSkillHints } from './pack-skill-hints.ts'

export function addPack(
  context: ProjectContext,
  request: string,
  folder?: string,
): Promise<ProjectReport> {
  if (folder !== undefined) validateProjectScope(context, folder)

  return withUpgradeLock(context, async () => {
    const location = manifestLocation(context)
    let manifest = manifestForWrite(context, location)

    const alternative =
      folder === undefined
        ? undefined
        : Object.keys(manifest.scopes ?? {}).find(
            (path) =>
              path !== folder && path.toLowerCase() === folder.toLowerCase(),
          )

    if (alternative !== undefined)
      throw new Error(
        `Scope "${folder}" differs only in case from "${alternative}". Use "${alternative}".`,
      )
    if (folder !== undefined)
      scopeDirectory(context, folder, Object.keys(manifest.scopes ?? {}))

    const lock = readLock(context)
    let selection: { name: string; version?: string }
    let duplicate: OutputLine | undefined

    if (request.endsWith('.json')) {
      const direct = locateDirectPack(
        pathValue(context.root),
        request,
        context.cwd,
      )

      const sources = { ...manifest.sources }

      // The route's hash names the source. An upgrade can leave that name on a
      // source with another route, so hash with a counter until the name is free.
      const alias = generatedAlias(
        direct.path,
        (name) => Object.hasOwn(sources, name) && sources[name] !== direct.path,
      )

      const twin = duplicateSource(
        manifest,
        alias,
        direct.path,
        direct.descriptor.name,
      )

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
            : [
                `Remove ${key} to keep only the new source. ${lineBreakReason}`,
              ]),
        ])
      }

      sources[alias] = direct.path
      manifest = { ...manifest, sources }

      selection = {
        name: `${alias}/${direct.descriptor.name}`,
        version: direct.descriptor.version,
      }
    } else {
      selection = packRequest(request)
    }

    const { name, version } = selection
    const scopes = manifest.scopes ?? {}

    const packs =
      folder === undefined
        ? manifest.packs
        : Object.hasOwn(scopes, folder)
          ? scopes[folder]!.packs
          : {}

    const existing = Object.hasOwn(packs, name) ? packs[name] : undefined

    const existingVersion =
      typeof existing === 'string' ? existing : existing?.version

    const selected =
      existing !== undefined &&
      (version === undefined || version === existingVersion)
        ? await selectPinnedPack(context, manifest, name, { lock, folder })
        : await selectPack(
            sourceRoot(context, manifest),
            manifest.sources,
            name,
            undefined,
            {
              version,
              knownPacks: lockedPackNames(lock),
              onProgress: context.onProgress,
            },
          )

    const nextPacks = { ...packs, [name]: selected.pin }

    const next =
      folder === undefined
        ? { ...manifest, packs: nextPacks }
        : {
            ...manifest,
            scopes: { ...scopes, [folder]: { packs: nextPacks } },
          }

    const resolved = await resolveSelections(context, next, lock, {
      override: selected,
      folder,
    })

    const { messages, counts } = write(context, location, next, resolved, true)

    const status = toned('success', [
      mark('verb', 'Selected'),
      ' ',
      mark('pack', `${name}@${selected.pack.version}`),
      ...(folder === undefined ? [] : [' for ', mark('path', folder)]),
      ' and synced guidance.',
    ])

    return {
      counts,
      lines: [
        status,
        ...packSkillHints(context, {
          selected,
          sources: manifest.sources,
          folder,
        }),
        ...(duplicate ? [duplicate] : []),
        ...messages,
      ],
    }
  })
}

export function removePack(
  context: ProjectContext,
  request: string,
  folder?: string,
): Promise<ProjectReport> {
  if (folder !== undefined) validateProjectScope(context, folder)

  const { name, version } = packRequest(request)

  if (version !== undefined)
    throw new Error('Remove a pack by name without @version.')

  return reconcileProject(context, { remove: { name, folder } })
}

import { AtlasError } from '../errors/index.ts'
import {
  mark,
  toned,
  type OutputLine,
  type OutputPart,
} from '../output/index.ts'
import { packRequest, selectPack, type Selection } from '../manifest/index.ts'
import { type ProjectContext } from './context.ts'
import { withUpgradeLock } from './write-lock.ts'
import { manifestLocation, manifestForWrite } from './manifest-file.ts'
import { readLock } from './lockfile.ts'
import { validateProjectScope, scopeDirectory } from './scopes/index.ts'
import { sourceRoot } from './sources.ts'
import {
  lockedPackNames,
  selectPinnedPack,
  resolveSelections,
} from './selection.ts'
import { write } from './write-plan.ts'
import { type ProjectReport } from './report.ts'
import { packSkillHints } from './pack-skill-hints.ts'
import { directPackRequest } from './direct-pack-request.ts'

export function addPack(
  context: ProjectContext,
  request: string,
  folder?: string,
): Promise<ProjectReport> {
  return addPacks(context, [request], folder)
}

export function addPacks(
  context: ProjectContext,
  requests: readonly string[],
  folder?: string,
): Promise<ProjectReport> {
  if (folder !== undefined) validateProjectScope(context, folder)

  return withUpgradeLock(context, async () => {
    const location = manifestLocation(context)
    let manifest = manifestForWrite(context, location)
    const scopes = manifest.scopes ?? {}

    if (folder !== undefined) {
      const alternative = Object.keys(scopes).find(
        (path) =>
          path !== folder && path.toLowerCase() === folder.toLowerCase(),
      )

      if (alternative !== undefined)
        throw new Error(
          `Scope "${folder}" differs only in case from "${alternative}". Use "${alternative}".`,
        )

      scopeDirectory(context, folder, Object.keys(scopes))
    }

    const lock = readLock(context)
    const knownPacks = lockedPackNames(lock)

    const packs =
      folder === undefined ? manifest.packs : (scopes[folder]?.packs ?? {})

    const nextPacks = { ...packs }
    const selections = new Map<string, Selection>()
    const warnings: OutputLine[] = []

    for (const request of requests) {
      const direct = request.endsWith('.json')
        ? directPackRequest(context, manifest, request)
        : undefined

      if (direct) {
        manifest = direct.manifest

        if (direct.warning) warnings.push(direct.warning)
      }

      const { name, version } = direct ?? packRequest(request)
      const existing = Object.hasOwn(packs, name) ? packs[name] : undefined

      const existingVersion =
        typeof existing === 'string' ? existing : existing?.version

      if (selections.has(name))
        throw new AtlasError(
          'duplicate-pack',
          `Pack "${name}" appears more than once.`,
          {
            why: 'A scope can pin each pack only once.',
            next: [
              [
                'Run ',
                mark('command', 'atlas add'),
                ' and list each pack once.',
              ],
            ],
          },
        )

      if (requests.length > 1 && existing !== undefined)
        throw new AtlasError(
          'already-selected-pack',
          `Pack "${name}" is already selected.`,
          {
            why:
              folder === undefined
                ? `This profile already pins ${name}@${existingVersion}.`
                : `Scope "${folder}" already pins ${name}@${existingVersion}.`,
            next: [
              [
                'Run ',
                mark('command', 'atlas add'),
                ' again with only new packs.',
              ],
            ],
          },
        )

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
                knownPacks,
                onProgress: context.onProgress,
              },
            )

      selections.set(name, selected)
      nextPacks[name] = selected.pin
    }

    const next =
      folder === undefined
        ? { ...manifest, packs: nextPacks }
        : { ...manifest, scopes: { ...scopes, [folder]: { packs: nextPacks } } }

    const resolved = await resolveSelections(context, next, lock, {
      overrides: selections,
      folder,
    })

    const { messages, counts } = write(context, location, next, resolved, true)
    const selected = [...selections.values()]

    const pins = selected.flatMap<OutputPart>(({ pack }, index) => [
      ...(index === 0 ? [] : [', ']),
      mark('pack', `${pack.name}@${pack.version}`),
    ])

    const status = toned('success', [
      mark('verb', 'Selected'),
      ' ',
      ...pins,
      ...(folder === undefined ? [] : [' for ', mark('path', folder)]),
      ' and synced guidance.',
    ])

    return {
      counts,
      lines: [
        status,
        ...selected.flatMap((selection) =>
          packSkillHints(context, {
            selected: selection,
            sources: manifest.sources,
            folder,
          }),
        ),
        ...warnings,
        ...messages,
      ],
    }
  })
}

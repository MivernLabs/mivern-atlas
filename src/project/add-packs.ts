import { AtlasError } from '../errors/index.ts'
import { mark, toned } from '../output/index.ts'
import { packRequest, preparePack, type Selection } from '../manifest/index.ts'
import { type ProjectContext, scopeFlags, scopedStep } from './context.ts'
import { withUpgradeLock } from './write-lock.ts'
import { manifestLocation, manifestForWrite } from './manifest-file.ts'
import { readLock } from './lockfile.ts'
import {
  validateProjectScope,
  scopeDirectory,
  validateScopeSpelling,
} from './scopes/index.ts'
import { sourceRoot } from './sources.ts'
import {
  lockedPackNames,
  selectPinnedPack,
  resolveSelections,
} from './selection.ts'
import { write } from './write-plan.ts'
import { checkGuidanceEdits } from './plan-guidance-writes.ts'
import { type ProjectReport } from './report.ts'
import { packSkillHints } from './pack-skill-hints.ts'
import { directPackRequest, packSourceWarnings } from './direct-pack-request.ts'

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

  return withUpgradeLock(context, async (skillPaths) => {
    const location = manifestLocation(context)
    let manifest = manifestForWrite(context, location)
    const scopes = manifest.scopes ?? {}

    if (folder !== undefined) {
      validateScopeSpelling(folder, Object.keys(scopes))
      scopeDirectory(context, folder, Object.keys(scopes))
    }

    const lock = readLock(context)
    const knownPacks = lockedPackNames(lock)

    const packs =
      folder === undefined ? manifest.packs : (scopes[folder]?.packs ?? {})

    const nextPacks = { ...packs }
    const pending = new Set<string>()
    const parsed = []
    const directPacks = new Set<string>()

    for (const request of requests) {
      const direct = request.endsWith('.json')
        ? directPackRequest(context, manifest, request)
        : undefined

      if (direct) {
        manifest = direct.manifest
        directPacks.add(direct.name)
      }

      const { name, version } = direct ?? packRequest(request)
      const existing = Object.hasOwn(packs, name) ? packs[name] : undefined

      const existingVersion =
        typeof existing === 'string' ? existing : existing?.version

      if (pending.has(name))
        throw new AtlasError(
          'duplicate-pack',
          `Pack "${name}" appears more than once.`,
          {
            why: 'A scope can pin each pack only once.',
            next: [
              [
                'Run ',
                ...scopedStep(context, 'atlas add', folder),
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
                ? `${location.label} already pins ${name}@${existingVersion}.`
                : `${location.label} already pins ${name}@${existingVersion} in scope "${folder}".`,
            next: [
              [
                'Run ',
                ...scopedStep(context, 'atlas add', folder),
                ' again with only new packs.',
              ],
            ],
          },
        )

      pending.add(name)
      parsed.push({ name, version, existing, existingVersion })
    }

    const root = sourceRoot(context, manifest)

    const changesPins = parsed.some(
      ({ version, existing, existingVersion }) =>
        existing === undefined ||
        (version !== undefined && version !== existingVersion),
    )

    let guidanceChecked = false

    const beforeRemote = async () => {
      if (guidanceChecked) return

      await checkGuidanceEdits(context, manifest, { lock, folder, changesPins })
      guidanceChecked = true
    }

    const prepared = parsed.map(
      ({ name, version, existing, existingVersion }) => ({
        name,
        pack:
          existing !== undefined &&
          (version === undefined || version === existingVersion)
            ? () =>
                selectPinnedPack(context, manifest, name, {
                  lock,
                  folder,
                  beforeRemote,
                })
            : preparePack(root, manifest.sources, name, undefined, {
                version,
                knownPacks,
                flags: scopeFlags(context),
                onProgress: context.onProgress,
                beforeRemote,
              }),
      }),
    )

    const selections = new Map<string, Selection>()

    for (const { name, pack } of prepared) {
      const selected = typeof pack === 'function' ? await pack() : pack

      selections.set(name, selected)
      nextPacks[name] = selected.pin
    }

    const next =
      folder === undefined
        ? { ...manifest, packs: nextPacks }
        : {
            ...manifest,
            scopes: {
              ...scopes,
              [folder]: { ...scopes[folder], packs: nextPacks },
            },
          }

    const warnings = packSourceWarnings(context, next, directPacks)

    const resolved = await resolveSelections(context, next, lock, {
      overrides: new Map([[folder, selections]]),
      beforeRemote,
    })

    const { messages, counts } = write(context, location, next, resolved, {
      writeManifest: true,
      skillPaths: skillPaths(),
    })

    const selected = [...selections.values()]

    const pins = selected.map(({ pack }) =>
      mark('pack', `${pack.name}@${pack.version}`),
    )

    const multiple = pins.length > 1

    const status = toned('success', [
      mark('verb', 'Selected'),
      ' ',
      multiple ? `${pins.length} packs` : pins[0]!,
      ...(multiple || folder === undefined
        ? []
        : [' for ', mark('path', folder)]),
      ' and synced guidance.',
    ])

    return {
      counts,
      lines: [
        status,
        ...(multiple
          ? pins.map((pin) => [
              '  ',
              ...(folder === undefined ? [] : [mark('path', folder), '/']),
              pin,
            ])
          : []),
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

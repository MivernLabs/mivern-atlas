import { basename, isAbsolute } from 'node:path'
import { routePlanCause } from '../route-plan-error.ts'
import { AtlasError } from '../../errors/index.ts'
import {
  type PathValue,
  DestinationPlan,
  anchorPath,
} from '../../files/index.ts'
import { packRequest } from '../../manifest/index.ts'
import { type CommandScope, scopedCommand } from '../../output/index.ts'
import { detectHosts, allHosts } from '../../hosts/index.ts'
import { MissingSkillCatalog } from '../local-catalog.ts'
import { loadSkill, type Options } from '../load.ts'
import {
  type SkillState,
  type SkillSelection,
  migrateSkillState,
  installRecords,
} from '../state/index.ts'
import {
  personalManifest,
  exactSelection,
  recordedSpelling,
  movedPackSkill,
  locateSource,
  sourceFolder,
  isLocalRequest,
} from '../sources.ts'
import { skillLineEndingMismatch } from '../checkout-line-endings.ts'
import { digest } from '../resources.ts'
import { selectionRoot } from '../routes.ts'
import { skillName } from '../metadata.ts'
import { planRecovery } from '../recovery/index.ts'
import { selectedReaders } from '../readers.ts'
import { selectedSources } from '../kept-copy.ts'
import { movedPackSources } from '../moved-sources.ts'
import { type SourceFolders } from '../source-holders.ts'
import { stagedCatalogAdvice } from './catalog-advice.ts'
import { planInstall, reserveRecoveryTargets } from './plan.ts'

export async function prepareInstall(
  root: string,
  request: string,
  options: Options & CommandScope,
  scope: PathValue,
  ledger: SkillState,
  update?: {
    name: string
    selection: SkillSelection
    source: string | undefined
    loadedSources: SourceFolders
  },
) {
  const home = options.scope === 'user' ? scope : undefined

  const manifest =
    home === undefined ? undefined : personalManifest(home).manifest

  const machineHosts =
    home === undefined
      ? undefined
      : (manifest?.hosts ??
        detectHosts(home.written, process.env.PATH ?? '', root, options.home))

  const hosts =
    options.hosts === 'all'
      ? allHosts
      : (options.hosts ?? machineHosts ?? allHosts)

  if (hosts.length === 0)
    throw new Error(
      `No user hosts detected. Run ${scopedCommand('atlas hosts', options.flags)} or select a host with --host.`,
    )

  const catalog =
    manifest?.sources &&
    !request.startsWith('.') &&
    !isAbsolute(request) &&
    !request.startsWith('https://') &&
    Object.hasOwn(manifest.sources, request.split('/')[0]!)

  const sourceRoot =
    home !== undefined && update !== undefined
      ? selectionRoot(home, update.selection)
      : catalog
        ? home!.written
        : root

  const packUpdate =
    update !== undefined &&
    !isLocalRequest(request) &&
    !request.startsWith('https://')

  const skillRequest = packUpdate ? packRequest(request).name : request

  const catalogUpdate = packUpdate
    ? {
        name: update.name,
        folder: options.name ?? (update.source && basename(update.source)),
        pack: skillRequest,
        origin: update.selection.from !== undefined ? sourceRoot : undefined,
        flags: options.flags,
      }
    : undefined

  const skill = await loadSkill(
    sourceRoot,
    skillRequest,
    options,
    home,
    catalogUpdate ? { update: catalogUpdate } : undefined,
  ).catch((error: unknown) => {
    if (!(error instanceof MissingSkillCatalog)) throw error

    const advice = stagedCatalogAdvice({
      folder: error.folder,
      root: scope,
      command: options,
      state: migrateSkillState(ledger.read(), home, manifest !== undefined),
      machineHosts,
      profile: manifest !== undefined,
    })

    if (advice === undefined) throw error

    throw new AtlasError(error.code, error.what, { next: [advice] })
  })

  if (update !== undefined) {
    const loaded = sourceFolder(skill.source, (route) =>
      locateSource(root, scope, home !== undefined, route),
    )

    if (loaded !== undefined) update.loadedSources.add(loaded, update.name)
  }

  const name = skillName(skill.files)

  if (update !== undefined && update.name !== name)
    throw new Error(
      `The source for skill "${update.name}" now declares "${name}". Restore its name, or remove the old selection and add the new skill.`,
    )

  const sha256 = digest(skill.files)

  const exact = exactSelection(
    sourceRoot,
    skillRequest,
    skill,
    options,
    home !== undefined && options.hosts === undefined ? [] : hosts,
    home,
  )

  const next =
    update === undefined
      ? exact
      : {
          ...update.selection,
          request: packUpdate ? exact.request : request,
          ref: exact.ref,
          name: packUpdate ? skill.resourceName : update.selection.name,
        }

  const respelling = await recordedSpelling(
    migrateSkillState(ledger.read(), home, manifest !== undefined),
    {
      name,
      skill,
      next,
      options: { ...options, name: next.name },
      root,
      scope,
      home,
    },
  )

  function plan() {
    const raw = ledger.read()
    const state = migrateSkillState(raw, home, manifest !== undefined)

    const previous = Object.hasOwn(state.selections, name)
      ? state.selections[name]
      : undefined

    const oldPin = Object.hasOwn(state.pins, name)
      ? state.pins[name]
      : undefined

    const respelled =
      respelling !== undefined && oldPin?.source === respelling.recorded

    const chosen = respelled ? { ...skill, source: respelling.source } : skill
    const selection = respelled ? respelling.selection : next

    const moved =
      oldPin !== undefined &&
      movedPackSkill(
        previous,
        selection,
        { recorded: oldPin.source, loaded: chosen.source },
        (route) => locateSource(root, scope, home !== undefined, route),
      )

    if (oldPin && oldPin.source !== chosen.source && !respelled && !moved)
      throw new Error(
        `Skill "${name}" is already declared from a different source.`,
      )

    if (
      oldPin &&
      oldPin.source === chosen.source &&
      oldPin.revision === chosen.revision &&
      oldPin.sha256 !== sha256
    ) {
      const lineEndings = skillLineEndingMismatch({
        name,
        root: scope,
        scope: options.scope,
        folder: sourceFolder(oldPin.source, (route) =>
          locateSource(root, scope, home !== undefined, route),
        ),
        files: chosen.files,
        pinned: oldPin.sha256,
      })

      if (lineEndings !== undefined) throw lineEndings
    }

    if (
      oldPin &&
      skill.revision !== undefined &&
      oldPin.revision === skill.revision &&
      oldPin.sha256 !== sha256
    ) {
      throw new Error(
        `Skill "${name}" changed under the locked revision. Restore the content or publish a new version.`,
      )
    }

    const savedHosts =
      selection.hosts.length === 0 || previous?.hosts.length === 0
        ? []
        : [...new Set([...(previous?.hosts ?? []), ...selection.hosts])].sort()

    const selected =
      savedHosts.length === 0
        ? [...new Set([...hosts, ...selection.hosts])]
        : savedHosts

    const destinations = new DestinationPlan(scope)

    // Recovery and retirement keep a copy that is or holds the source this
    // command loads or the source of another selected skill.
    const loaded = sourceFolder(chosen.source, (route) =>
      locateSource(root, scope, home !== undefined, route),
    )

    const sources = selectedSources(
      scope,
      home !== undefined,
      state.pins,
      state.selections,
    )

    sources.found(name, loaded)

    const recoveries = planRecovery(
      scope,
      options,
      destinations,
      selectedReaders({
        root: scope,
        scope: options.scope,
        state,
        active: machineHosts,
        profile: manifest !== undefined,
      }),
      { state, loading: sources },
    )

    const earlierSources = new Map(
      movedPackSources({
        root: sourceRoot,
        selection,
        skill: chosen,
        records: installRecords(state, name),
        home,
      }),
    )

    if (update !== undefined && moved && oldPin?.revision !== undefined)
      earlierSources.set(oldPin.revision, oldPin.source)

    let install

    try {
      install = planInstall({
        root: scope,
        scope: options.scope,
        flags: options.flags,
        selected,
        name,
        skill: chosen,
        sha256,
        previous: oldPin,
        rerunAdd: true,
        dryRun: options.dryRun,
        installs: installRecords(state, name),
        recoveries,
        sources,
        loadedSources: update?.loadedSources,
        destinations,
        machineHosts:
          home !== undefined && savedHosts.length === 0
            ? machineHosts
            : undefined,
        legacySource: raw.pins[name]?.source,
        moved: earlierSources,
        catalogRoot:
          home === undefined
            ? undefined
            : selection.from === undefined
              ? home.written
              : anchorPath(home, selection.from),
      })
    } catch (error) {
      throw routePlanCause(error)
    }

    reserveRecoveryTargets(recoveries, [install], destinations)

    return { state, savedHosts, recoveries, install, chosen, selection }
  }

  return { plan, home, name, sha256 }
}

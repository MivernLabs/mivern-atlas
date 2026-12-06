import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { mark, toned, type OutputLine } from '../../output/index.ts'
import {
  portablePath,
  type PathValue,
  type DestinationPlan,
  fileIdentity,
} from '../../files/index.ts'
import { coverSkillDirs } from '../../hosts/index.ts'
import {
  type SkillRoute,
  decodeRoute,
  skillInstallRoute,
  skillResources,
  skillDestination,
} from '../routes.ts'
import {
  type ObsoleteCopy,
  copyPin,
  planRetirements,
} from '../retirement/index.ts'
import {
  type CopyPin,
  checkObsolete,
  ownershipAt,
  editedMarker,
  withPinFiles,
} from '../ownership.ts'
import {
  skillStateLabel,
  type InstallPath,
  type SkillScope,
  type SkillHost,
  type Skill,
  type SkillPin,
} from '../state/index.ts'
import { type Recovery, stageRoute } from '../recovery/index.ts'
import {
  EditedMarkerUpdateStop,
  editedMarkerMessage,
} from '../marker-messages.ts'
import { transactionPaths } from '../transactions/index.ts'
import { type SourceFolders } from '../source-holders.ts'
import { planRoute } from '../route-plan-error.ts'
import { sameCatalogVersion } from '../catalog-revision.ts'
import { planTarget } from './target.ts'

export type InstallItem = SkillRoute & {
  action: 'install' | 'adopt' | 'current' | 'update'
  id?: string
  adopted: boolean
  identity?: string
  expected?: CopyPin
  // The folder identity the record keeps for a copy whose ownership file
  // was edited. Atlas reports the edit and leaves the copy as it is.
  editedMarker?: string
}

export type InstallPlan = {
  items: InstallItem[]
  obsolete: ObsoleteCopy[]
  paths: InstallPath[]
  summary: OutputLine[]
  legacySource?: string
  catalogRoot?: string
  moved?: ReadonlyMap<string, string>
  installs: readonly InstallPath[] | undefined
  locked: string | undefined
  // The source folders of the other skills the scope selects or the command
  // loads. Retirement keeps a copy that is or holds one.
  sources?: SourceFolders
  loadedSources?: SourceFolders | undefined
}

export function planInstall(options: {
  root: PathValue
  scope: SkillScope
  flags: string | undefined
  selected: SkillHost[]
  rerunAdd?: boolean
  dryRun?: boolean
  name: string
  skill: Skill
  sha256: string
  previous: SkillPin | undefined
  installs?: InstallPath[]
  recoveries: Recovery[]
  destinations: DestinationPlan
  machineHosts?: SkillHost[]
  legacySource?: string
  catalogRoot?: string
  adoptRecorded?: boolean
  sources?: SourceFolders
  loadedSources?: SourceFolders | undefined
  // The sources of earlier versions of this pack skill whose folder moved.
  // Only an update reads them. Retirement keeps such a copy.
  moved?: ReadonlyMap<string, string>
}): InstallPlan {
  const {
    root,
    scope,
    selected,
    name,
    skill,
    sha256,
    previous,
    recoveries,
    destinations,
    legacySource,
    catalogRoot,
    moved,
  } = options

  const user = scope === 'user'

  const recorded =
    previous?.paths?.map((path) => ({
      ...path,
      ...decodeRoute(root, scope, name, path),
    })) ?? []

  const recordedDestinations = recorded.map(({ destination }) => destination)
  const items: InstallItem[] = []
  const summary: OutputLine[] = []
  const resources = skillResources(skill.files)

  for (const dir of coverSkillDirs(selected, scope)) {
    const requested = join(root.written, dir, name)

    planRoute(requested, () => {
      const route = skillInstallRoute(root, requested, {
        ...options,
        recordedDestinations,
      })

      destinations.add(route.requested, route.destination)

      const recovery = recoveries.find(
        (entry) => entry.route.destination === route.destination,
      )

      skillDestination(root, scope, route, resources, {
        inspectMarker: recovery?.backup === undefined && !recovery?.resume,
      })

      const existing = recovery?.backup ?? route.destination
      const identity = fileIdentity(existing)

      // Recovery finishes a journaled removal before this install publishes,
      // unless it keeps the copy. A removal record without a staging identity
      // never moved the copy, and recovery only discards it.
      const removing =
        recovery?.removal?.action === 'finish' && !recovery.removal.leaves

      // An interrupted in-place update that recovery finishes leaves the
      // recorded publication in the copy, which is still mixed on disk.
      const settled = recovery?.resume
        ? recovery.transaction.publication
        : undefined

      const sameRoute = (copy: SkillRoute) =>
        copy.requested === route.requested &&
        copy.destination === route.destination

      const receipt = recorded.find(
        (copy) =>
          sameRoute(copy) &&
          copy.identity !== undefined &&
          copy.identity === identity,
      )

      const recoveredCopy = recovery?.published
        ? recovery.transaction.publication
        : recovery?.adopted
          ? recovery.transaction.adoption
          : undefined

      const recordedCopy =
        receipt?.identity === undefined
          ? undefined
          : {
              pin: withPinFiles(copyPin(previous!, receipt, moved), options),
              identity: receipt.identity,
            }

      const lockedCopy = recordedCopy?.pin

      const action = removing
        ? 'install'
        : planTarget({
            route,
            skill,
            sha256,
            root,
            previous,
            recorded: recordedCopy,
            installs: options.installs,
            sources: options.sources,
            loadedSources: options.loadedSources,
            locked: previous?.sha256,
            flags: options.flags,
            rerunAdd: options.rerunAdd,
            dryRun: options.dryRun,
            home: user ? root : undefined,
            restored: recovery?.backup,
            settled,
            legacySource,
            catalogRoot,
            moved,
          })

      // Sync takes over a verified copy that has no install record of this
      // machine for this folder, as in a fresh clone or a copied profile, at a
      // route the lock lists or for a lock without routes. It records the copy
      // as adopted, because nothing on this machine shows that Atlas created it.
      const adoptionBaseline =
        options.adoptRecorded &&
        action === 'current' &&
        previous &&
        (!previous.paths?.length || recorded.some(sameRoute)) &&
        !recoveredCopy &&
        !lockedCopy
          ? withPinFiles(previous, options)
          : undefined

      const marker = adoptionBaseline && ownershipAt(existing, user)

      const adoptionPin =
        marker &&
        marker.sha256 === adoptionBaseline?.sha256 &&
        sameCatalogVersion(marker, adoptionBaseline)
          ? { ...adoptionBaseline, revision: marker.revision }
          : adoptionBaseline

      const expected = recoveredCopy ?? lockedCopy ?? adoptionPin

      // Inspection verified every file of a settled publication.
      const authorized =
        !removing &&
        expected !== undefined &&
        (settled !== undefined ||
          checkObsolete(existing, expected, user ? root : undefined, options))

      const edited =
        !authorized &&
        !removing &&
        lockedCopy !== undefined &&
        expected === lockedCopy &&
        editedMarker(
          existing,
          lockedCopy,
          receipt?.identity,
          user ? root : undefined,
          options,
        )

      if (action === 'update' && edited)
        throw new EditedMarkerUpdateStop({
          target: route.destination,
          flags: options.flags,
          existing,
          dryRun: options.dryRun,
          rerunAdd: options.rerunAdd,
        })

      if (action === 'update' && !authorized) {
        throw new Error(
          `Atlas did not record publishing or adopting ${portablePath(route.destination)}. Move the existing skill aside before installing this version.`,
        )
      }

      // An update or a recovered publication keeps what the copy's earlier
      // record says about adoption.
      const adopted =
        action === 'adopt' ||
        (adoptionPin !== undefined && authorized) ||
        (action !== 'install' &&
          (recovery?.transaction.publication?.adopted ??
            (recovery?.adopted || receipt?.adopted || false)))

      const item = {
        ...route,
        action,
        adopted,
        identity: authorized ? identity : undefined,
        expected,
        editedMarker: edited ? identity : undefined,
      }

      if (action !== 'current') {
        const id = randomUUID()
        const { staging } = transactionPaths(root, scope, route, id)
        const stage = stageRoute(route, staging)
        destinations.add(stage.requested, stage.destination)

        skillDestination(
          root,
          scope,
          stage,
          resources.map((file) => join('staged', file)),
        )

        items.push({ ...item, id })
      } else {
        items.push(item)
      }

      const { destination } = route

      summary.push(
        toned('success', [
          mark('verb', action),
          ': ',
          ...(requested === destination
            ? []
            : [mark('path', skillStateLabel(root, scope, requested)), ' -> ']),
          mark('path', skillStateLabel(root, scope, destination)),
        ]),
      )

      if (edited) {
        summary.push(
          toned(
            'warning',
            editedMarkerMessage({
              target: destination,
              flags: options.flags,
              existing,
              dryRun: options.dryRun,
            }),
          ),
        )
      }
    })
  }

  const { obsolete, paths } = planRetirements(options, { recorded, items })

  return {
    items,
    summary,
    obsolete,
    paths,
    legacySource,
    catalogRoot,
    moved,
    installs: options.installs,
    locked: previous?.sha256,
    sources: options.sources,
    loadedSources: options.loadedSources,
  }
}

export function reserveRecoveryTargets(
  recoveries: Recovery[],
  installs: InstallPlan[],
  destinations: DestinationPlan,
): void {
  const planned = new Set(
    installs.flatMap(({ items, obsolete }) =>
      [...items, ...obsolete].map(({ destination }) => destination),
    ),
  )

  for (const { backup, route } of recoveries) {
    if (backup && !planned.has(route.destination))
      destinations.add(route.requested, route.destination)
  }
}

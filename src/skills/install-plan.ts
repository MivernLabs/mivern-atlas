// This file stays above 300 lines until the split right after this change moves retirement planning out.
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  portablePath,
  type PathValue,
  type DestinationPlan,
  fileIdentity,
} from '../files/index.ts'
import { coverSkillDirs } from '../hosts/index.ts'
import {
  type SkillRoute,
  decodeRoute,
  skillRoute,
  skillDestination,
  recordRoute,
} from './routes.ts'
import { planTarget } from './plan-target.ts'
import {
  type ObsoleteCopy,
  copyPin,
  publicationCandidate,
  planRetirement,
} from './retire.ts'
import {
  type CopyPin,
  checkObsolete,
  editedMarker,
  editedMarkerMessage,
} from './ownership.ts'
import {
  type InstallPath,
  type SkillScope,
  type SkillHost,
  type Skill,
  type SkillPin,
} from './state/index.ts'
import { type Recovery, stageRoute } from './recovery.ts'
import { marker } from './resources.ts'
import { transactionPaths } from './transactions.ts'
import { sourceFolder, locateSource } from './sources.ts'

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
  summary: string
  legacySource?: string
  catalogRoot?: string
  // The source folders of the other skills the scope selects or the command
  // loads. Retirement keeps a copy that is or holds one.
  sources?: ReadonlySet<string>
}

export function planInstall(options: {
  root: PathValue
  scope: SkillScope
  selected: SkillHost[]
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
  sources?: ReadonlySet<string>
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
    machineHosts,
    legacySource,
    catalogRoot,
  } = options

  const user = scope === 'user'

  const recorded =
    previous?.paths?.map((path) => ({
      ...path,
      ...decodeRoute(root, scope, name, path),
    })) ?? []

  const items: InstallItem[] = []
  const paths: InstallPath[] = []
  const resources = [...skill.files.map((file) => file.path), marker]

  for (const dir of coverSkillDirs(selected, scope)) {
    const route = skillRoute(root, scope, join(root.written, dir, name))
    destinations.add(route.requested, route.destination)
    skillDestination(root, scope, route, resources)

    const recovery = recoveries.find(
      (entry) => entry.route.destination === route.destination,
    )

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

    const action = removing
      ? 'install'
      : planTarget({
          target: route.destination,
          skill,
          sha256,
          home: user ? root : undefined,
          restored: recovery?.backup,
          settled,
          legacySource,
          catalogRoot,
        })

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

    const lockedCopy =
      receipt?.identity === undefined ? undefined : copyPin(previous!, receipt)

    // Sync takes over a verified copy that has no install record of this
    // machine for this folder, as in a fresh clone or a copied profile, at a
    // route the lock lists or for a lock without routes. It records the copy
    // as adopted, because nothing on this machine shows that Atlas created it.
    const adoptionPin =
      options.adoptRecorded &&
      action === 'current' &&
      previous &&
      (!previous.paths?.length || recorded.some(sameRoute)) &&
      !recoveredCopy &&
      !lockedCopy
        ? previous
        : undefined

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
      throw new Error(editedMarkerMessage(route.destination))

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
  }

  const obsolete: ObsoleteCopy[] = []

  // Only this machine's records, or its own interrupted publications, may stay
  // as install records for a copy no host on this machine uses.
  const local = (route: InstallPath) =>
    options.installs?.some(
      ({ requested, destination }) =>
        requested === route.requested && destination === route.destination,
    ) ?? false

  const candidates = new Map<
    string,
    { route: SkillRoute & InstallPath; pin: CopyPin; local: boolean }
  >(
    (previous?.paths ?? []).map((path, index) => [
      recorded[index]!.destination,
      {
        route: recorded[index]!,
        pin: copyPin(previous!, path),
        local: local(path),
      },
    ]),
  )

  for (const recovery of recoveries) {
    if (recovery.transaction.name !== name) continue

    const candidate = publicationCandidate(recovery)

    if (candidate)
      candidates.set(candidate.route.destination, { ...candidate, local: true })
  }

  for (const { route, pin, local } of candidates.values()) {
    if (items.some(({ destination }) => destination === route.destination))
      continue

    const backup = recoveries.find(
      (entry) => entry.route.destination === route.destination,
    )?.backup

    const retired = planRetirement({
      root,
      scope,
      name,
      route,
      pin,
      destinations,
      machineHosts,
      local,
      source: sourceFolder(pin.source, (path) =>
        locateSource(root.written, root, user, path),
      ),
      sources: options.sources,
      backup,
      legacySource,
      catalogRoot,
    })

    if (!retired) continue

    if (retired.keepRecord) {
      paths.push({
        ...recordRoute(root, route),
        identity: route.identity,
        adopted: route.adopted,
        sha256: pin.sha256,
        revision: pin.revision,
      })
    }

    obsolete.push(retired)
  }

  const summary = items
    .flatMap(({ requested, destination, action, editedMarker }) => [
      `${action}: ${requested === destination ? portablePath(destination) : `${portablePath(requested)} -> ${portablePath(destination)}`}`,
      ...(editedMarker ? [editedMarkerMessage(destination)] : []),
    ])
    .join('\n')

  return {
    items,
    summary,
    obsolete,
    paths,
    legacySource,
    catalogRoot,
    sources: options.sources,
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

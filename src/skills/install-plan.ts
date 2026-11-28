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
  planTarget,
  recordRoute,
} from './routes.ts'
import {
  type CopyPin,
  type ObsoleteCopy,
  copyPin,
  checkObsolete,
  publicationCandidate,
  planRetirement,
} from './retire.ts'
import {
  type InstallPath,
  type SkillScope,
  type SkillHost,
  type Skill,
  type SkillPin,
} from './state/index.ts'
import { type Recovery, stageRoute } from './recovery.ts'
import { marker } from './resources.ts'
import { markedAdopted } from './ownership.ts'
import { transactionPaths } from './transactions.ts'

export type InstallItem = SkillRoute & {
  action: 'install' | 'adopt' | 'current' | 'update'
  id?: string
  adopted: boolean
  identity?: string
  expected?: CopyPin
}

export type InstallPlan = {
  items: InstallItem[]
  obsolete: ObsoleteCopy[]
  paths: InstallPath[]
  summary: string
  legacySource?: string
  catalogRoot?: string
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
  lockRoutes?: InstallPath[]
  recoveries: Recovery[]
  destinations: DestinationPlan
  machineHosts?: SkillHost[]
  legacySource?: string
  catalogRoot?: string
  adoptRecorded?: boolean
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

    // Recovery finishes a journaled removal before this install publishes. A
    // removal record without a staging identity never moved the copy, and
    // recovery only discards it.
    const removing =
      recovery?.transaction.removal === true &&
      recovery.transaction.identity !== undefined

    const action = removing
      ? 'install'
      : planTarget({
          target: route.destination,
          skill,
          sha256,
          home: user ? root : undefined,
          restored: recovery?.backup,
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

    // A portable lock can identify the exact copy to adopt, but cannot prove who created it.
    // Older Atlas versions omitted routes for copies they adopted.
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

    const authorized =
      !removing &&
      expected !== undefined &&
      checkObsolete(existing, expected, user ? root : undefined, options)

    if (action === 'update' && !authorized) {
      throw new Error(
        `Atlas did not record publishing or adopting ${portablePath(route.destination)}. Move the existing skill aside before installing this version.`,
      )
    }

    // An update or a recovered publication keeps what the copy's earlier
    // record says about adoption.
    const carried =
      action === 'install'
        ? undefined
        : (recovery?.transaction.publication ??
          (recovery?.adopted ? { adopted: true } : receipt))

    const spelled = recordRoute(root, route)

    const machineRecord = options.installs?.find(
      ({ requested, destination }) =>
        requested === spelled.requested && destination === spelled.destination,
    )

    // This machine recorded another folder at this route, so Atlas cannot
    // show that it created the folder there now.
    const replaced =
      action !== 'install' &&
      action !== 'adopt' &&
      !recoveredCopy &&
      machineRecord?.identity !== undefined &&
      machineRecord.identity !== identity

    // A marked copy without a record of this machine, as in a fresh clone,
    // counts as one Atlas created when the lock lists its route. Atlas 0.2.0
    // and later list every route they install, and older versions omitted
    // the routes of copies they adopted.
    const unlisted =
      adoptionPin !== undefined &&
      options.lockRoutes !== undefined &&
      !options.lockRoutes.some((path) =>
        sameRoute(decodeRoute(root, scope, name, path)),
      )

    // The marker says whether Atlas adopted the copy. A marker from Atlas
    // 0.2.0 has no origin field, so this machine's record decides.
    const adopted =
      action === 'adopt' ||
      (action !== 'install' &&
        (markedAdopted(existing, user) || (carried?.adopted ?? false))) ||
      replaced ||
      (authorized && unlisted)

    const item = {
      ...route,
      action,
      adopted,
      identity: authorized ? identity : undefined,
      expected,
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
      route,
      pin,
      destinations,
      machineHosts,
      local,
      backup,
      legacySource,
      catalogRoot,
    })

    if (!retired) continue

    if (retired.keepRecord) {
      paths.push({
        ...recordRoute(root, route),
        identity: route.identity,
        adopted: route.adopted || retired.adopted,
        sha256: pin.sha256,
        revision: pin.revision,
      })
    }

    obsolete.push(retired)
  }

  const summary = items
    .map(
      ({ requested, destination, action }) =>
        `${action}: ${requested === destination ? portablePath(destination) : `${portablePath(requested)} -> ${portablePath(destination)}`}`,
    )
    .join('\n')

  return { items, summary, obsolete, paths, legacySource, catalogRoot }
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

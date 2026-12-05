import { join, relative } from 'node:path'
import {
  fileChange,
  fileIdentity,
  portablePath,
  type FileChange,
  type PathValue,
} from '../../files/index.ts'
import {
  skillRouteExists,
  type SkillState,
  type State,
  type SkillPin,
  type Skill,
} from '../state/index.ts'
import { type InstallPlan, installRecord } from '../install/index.ts'
import { type ObsoleteCopy } from '../retirement/index.ts'
import {
  recoveryChanges,
  deletedFiles,
  copyFiles,
  type Recovery,
} from '../recovery/index.ts'
import { marker } from '../resources.ts'
import { markerText } from '../ownership.ts'
import { skillSyncState } from './state-write.ts'

export function previewSkillWrites(options: {
  root: PathValue
  ledger: SkillState
  raw: State
  state: State
  prepared: {
    recoveries: Recovery[]
    copies: {
      plan: InstallPlan
      name: string
      skill: Skill
      sha256: string
      pin: SkillPin
      text: string
    }[]
    retiredPublications: ObsoleteCopy[]
  }
}): FileChange[] {
  const { root, ledger, raw, state, prepared } = options
  const { copies, recoveries, retiredPublications } = prepared

  const changes = recoveries.flatMap((entry) =>
    recoveryChanges(
      entry,
      Object.hasOwn(state.selections, entry.transaction.name),
    ),
  )

  const copyLocations = new Map<string, boolean>()

  for (const { route, backup, removal } of recoveries) {
    if (backup) copyLocations.set(route.destination, true)
    if (removal?.action === 'finish' && !removal.leaves)
      copyLocations.set(route.destination, false)
  }

  let newIdentity = false

  const records = copies.map(({ name, pin, plan, skill, sha256, text }) => {
    changes.push(...ledger.previewCache(pin, text))
    const paths = [...plan.paths]
    const copy = { source: skill.source, revision: skill.revision, sha256 }

    for (const item of plan.items) {
      const { action, destination } = item

      const existing =
        recoveries.find((entry) => entry.route.destination === destination)
          ?.backup ?? destination

      copyLocations.set(destination, true)
      let identity = item.identity ?? item.editedMarker

      if (action === 'adopt') {
        identity = fileIdentity(existing)

        changes.push(
          fileChange(join(destination, marker), undefined, markerText(copy)),
        )
      }

      if (action === 'install' || action === 'update') {
        // The published folder's identity is only known after staging.
        if (action === 'install' || !item.adopted) {
          newIdentity = true
          identity = ''
        }

        const files = [
          ...skill.files,
          { path: marker, bytes: Buffer.from(markerText(copy)) },
        ]

        const next = new Set(files.map(({ path }) => path))

        const previous = new Set(
          action === 'update'
            ? copyFiles(existing).map((path) =>
                portablePath(relative(existing, path)),
              )
            : [],
        )

        for (const path of previous) {
          if (!next.has(path))
            changes.push({ path: join(destination, path), action: 'delete' })
        }

        for (const { path, bytes } of files) {
          const target = join(destination, path)

          changes.push(
            previous.has(path)
              ? { path: target, action: 'change' }
              : fileChange(target, undefined, bytes),
          )
        }
      }

      paths.push(installRecord(root, item, copy, identity))
    }

    return { name, pin, paths }
  })

  for (const copy of [
    ...copies.flatMap(({ plan }) => plan.obsolete),
    ...retiredPublications,
  ]) {
    if (!copy.removable) continue

    copyLocations.set(copy.destination, false)

    const backup = recoveries.find(
      (entry) => entry.route.destination === copy.destination,
    )?.backup

    if (!backup) changes.push(...deletedFiles(copy.destination))
    else
      for (const file of copyFiles(backup))
        changes.push({
          path: join(copy.destination, relative(backup, file)),
          action: 'delete',
        })
  }

  const { next, pinsChanged, selectionsChanged } = skillSyncState(
    raw,
    state,
    records,
  )

  if (pinsChanged || selectionsChanged) {
    const routeExists = (path: string) =>
      copyLocations.get(path) ?? skillRouteExists(path)

    for (const change of ledger.previewWrites(next, {
      selectionsChanged,
      routeExists,
    })) {
      changes.push(
        newIdentity && change.path === ledger.installRecordsPath
          ? { path: change.path, action: change.action }
          : change,
      )
    }
  }

  return changes
}

import { join, relative } from 'node:path'
import {
  fileChange,
  fileIdentity,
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
import {
  type InstallPlan,
  installRecord,
  previewInPlace,
} from '../install/index.ts'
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
import {
  copyChanges,
  installedFiles,
  journalFiles,
  publishedFiles,
} from './copy-changes.ts'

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
  const resumed = new Map<string, ReturnType<typeof previewInPlace>>()

  for (const entry of recoveries) {
    const { route, backup, removal } = entry

    if (entry.resume) resumed.set(route.destination, previewInPlace(entry))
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

        const after = publishedFiles(skill.files, markerText(copy))
        const recovery = resumed.get(destination)

        const before = recovery
          ? journalFiles(recovery.before)
          : installedFiles(existing, action === 'update' ? after : undefined)

        // An update after recovery replaces the completed publication. Compare
        // what sync leaves against the live files before either operation.
        changes.push(...copyChanges(destination, before, after))
        resumed.delete(destination)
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

    const recovery = resumed.get(copy.destination)

    if (recovery) {
      changes.push(
        ...copyChanges(
          copy.destination,
          journalFiles(recovery.before),
          new Map(),
        ),
      )

      resumed.delete(copy.destination)
      continue
    }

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

  for (const [destination, recovery] of resumed) {
    changes.push(
      ...copyChanges(
        destination,
        journalFiles(recovery.before),
        journalFiles(recovery.after),
      ),
    )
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

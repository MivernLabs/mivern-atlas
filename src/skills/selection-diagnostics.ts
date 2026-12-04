import { join, dirname } from 'node:path'
import { type Diagnostic } from '../output/index.ts'
import { type PathValue, isAccessDenied } from '../files/index.ts'
import { coverSkillDirs } from '../hosts/index.ts'
import { errorMessage } from '../errors/index.ts'
import {
  type SkillScope,
  type SkillHost,
  type SkillState,
  lockedPin,
  installRecords,
} from './state/index.ts'
import {
  type SkillRoute,
  decodeRoute,
  hostUsesRoute,
  selectionRoot,
} from './routes.ts'
import { movedPackSources } from './moved-sources.ts'
import { syncHosts } from './sync-hosts.ts'
import { editedMarker } from './ownership.ts'
import { editedMarkerMessage } from './marker-messages.ts'
import { type RetirementCheck, copyPin } from './retirement/index.ts'
import { marker } from './resources.ts'
import { physicalIfReadable } from './path-forms.ts'
import { routeDiagnostics } from './route-diagnostics.ts'
import { selectionTracker, targetTracker } from './selection-tracking.ts'
import { unrecordedTargetDiagnostics } from './unrecorded-targets.ts'
import {
  formatSkillFailure,
  unpinnedLockMessage,
  type unpinnedCopyPaths,
} from './sync/index.ts'
import { type SourceFolders } from './source-holders.ts'

type State = ReturnType<SkillState['read']>

// What doctor says about the copies that the lock records for each selected
// skill, as sync would install, keep or retire them.
export function selectionDiagnostics(options: {
  directory: string
  root: PathValue
  scope: SkillScope
  selected: SkillHost[]
  profile: boolean
  state: State
  legacyPins: State['pins']
  lockLabel: string
  sources: SourceFolders
  holders: ReturnType<typeof unpinnedCopyPaths>
  label: (file: string) => string
  // The copy paths of journals that sync still recovers, and of those that
  // stop sync, with the routes whose failed check stops it.
  pending: ReadonlySet<string>
  restoringCopies: ReadonlySet<string>
  stoppedRoutes: readonly SkillRoute[]
  stoppedCopies: ReadonlySet<string>
  flags: string | undefined
  skillFiles?: (name: string) => readonly { path: string }[] | undefined
  retirement: RetirementCheck
}): {
  diagnostics: Diagnostic[]
  deniedCopies: Set<string>
  deniedIdentities: Set<string>
  reportedRoutes: Set<string>
  reportedLeftovers: Set<string>
  reportedLeftoverIdentities: Set<string>
} {
  const {
    directory,
    root,
    scope,
    selected,
    profile,
    state,
    legacyPins,
    lockLabel,
    sources,
    holders,
    label,
    pending,
    restoringCopies,
    stoppedRoutes,
    stoppedCopies,
    flags,
    skillFiles,
    retirement,
  } = options

  const diagnostics: Diagnostic[] = []
  const tracker = selectionTracker()

  for (const [name, selection] of Object.entries(state.selections)) {
    let pin

    try {
      pin = lockedPin(state, name, selection, flags)
    } catch (error) {
      const message = unpinnedLockMessage(name, {
        command: { scope, flags },
        sources,
        holders,
      })

      // Sync stops on a skill without a lock entry while it loads skills.
      diagnostics.push(
        retirement.targetAdvice.stop({
          phase: 'load',
          name,
          file: lockLabel,
          message: formatSkillFailure({ name, error, message }),
        }),
      )

      continue
    }

    const { hosts, machineHosts, skip } = syncHosts({
      name,
      selection,
      installs: installRecords(state, name),
      active: scope === 'user' ? selected : undefined,
      profile,
    })

    if (skip) {
      diagnostics.push({
        ok: true,
        level: 'warn',
        file: '~/.atlas/atlas.skills.json',
        message: skip,
      })

      continue
    }

    const installDirs = coverSkillDirs(hosts, scope)

    const moved = movedPackSources({
      root: scope === 'user' ? selectionRoot(root, selection) : directory,
      selection,
      skill: pin,
      records: installRecords(state, name),
      home: scope === 'user' ? root : undefined,
    })

    const targets = targetTracker()

    for (const path of pin.paths ?? []) {
      if (
        path.adopted &&
        scope === 'project' &&
        !installDirs.includes(dirname(path.requested))
      )
        continue

      let route: SkillRoute

      try {
        route = decodeRoute(root, scope, name, path)
      } catch {
        // recordedRouteDiagnostics reports every record that does not decode.
        continue
      }

      const file = join(route.destination, 'SKILL.md')

      const target = installDirs.includes(dirname(path.requested))
        ? route.requested
        : sharedTarget(route.destination)

      if (
        machineHosts !== undefined &&
        target === undefined &&
        !hostUsesRoute(root, route, machineHosts)
      ) {
        const overlap = retirement.routeOverlapError(route)

        if (overlap !== undefined) {
          retirement.markOverlapReported()

          diagnostics.push({
            ok: false,
            level: 'fail',
            file: label(file),
            message: errorMessage(overlap),
          })

          tracker.recordOutcome(route, { reported: false, denied: true })

          continue
        }

        diagnostics.push({
          ok: true,
          level: 'warn',
          file: label(file),
          message:
            'Skipped recorded skill path because no selected host on this machine uses it.',
        })

        continue
      }

      const record = installRecords(state, name)?.find(
        ({ requested, destination }) =>
          requested === path.requested && destination === path.destination,
      )

      const reported = stoppedRoutes.some(
        ({ requested, destination }) =>
          requested === route.requested && destination === route.destination,
      )

      const recovering = pending.has(route.destination)

      const { lines, readable, denied, skipLeftover, checkedTargets } =
        routeDiagnostics({
          root,
          scope,
          name,
          route,
          label: label(file),
          routeLabel: label(route.requested),
          selectedRequest: target,
          pending: recovering,
          reported,
          stopped: stoppedCopies.has(route.destination),
          restoring: restoringCopies.has(route.destination),
          checksGuidance: scope === 'project' || profile,
          flags,
          files: skillFiles?.(name),
          retirement,
        })

      diagnostics.push(...lines)
      targets.recordChecked(route, checkedTargets)
      tracker.recordOutcome(route, { reported, denied, skipLeftover })

      // A failed check of the copy's route or path, on the copy's line or on
      // a journal's, already says why Atlas cannot read the copy, as for a
      // host folder Atlas may not search. Doctor reads the copy's marker only
      // after those checks pass. Local edits do not stop that read, because
      // an edited marker can be their cause.
      if (reported || !readable) continue

      const markerPath = join(route.destination, marker)
      const { targetAdvice } = retirement

      if (
        target !== undefined &&
        targetAdvice.stops.targetStop?.requested === target &&
        targetAdvice.stops.targetStop.markerPath === markerPath
      ) {
        diagnostics.push(
          targetAdvice.line(
            target,
            label(markerPath),
            targetAdvice.stops.targetStop.message,
            name,
          ),
        )

        continue
      }

      let edited = false

      if (target !== undefined && !recovering && record !== undefined) {
        try {
          edited = editedMarker(
            route.destination,
            copyPin(pin, record, moved),
            record.identity,
            scope === 'user' ? root : undefined,
            {
              root,
              legacySource: legacyPins[name]?.source,
              catalogRoot:
                scope === 'user' ? selectionRoot(root, selection) : undefined,
            },
          )
        } catch (error) {
          if (!isAccessDenied(error)) throw error
        }
      }

      if (edited) {
        diagnostics.push({
          ok: true,
          level: 'warn',
          file: label(markerPath),
          message: editedMarkerMessage({ target: route.destination, flags }),
        })
      }
    }

    function sharedTarget(destination: string): string | undefined {
      const place = physicalIfReadable(destination)

      if (!retirement.targets(name).has(place)) return undefined

      const match = retirement.targetOf(place)

      return match?.name === name ? match.requested : undefined
    }

    diagnostics.push(
      ...unrecordedTargetDiagnostics({
        root,
        name,
        installDirs,
        checkedRequested: targets.checkedRequested,
        checkedDestinations: targets.checkedDestinations,
        stoppedCopies,
        pending,
        skillFiles,
        label,
        retirement,
        markDenied: tracker.markDenied,
      }),
    )
  }

  return {
    diagnostics,
    deniedCopies: tracker.deniedCopies,
    deniedIdentities: tracker.deniedIdentities,
    reportedRoutes: tracker.reportedRoutes,
    reportedLeftovers: tracker.reportedLeftovers,
    reportedLeftoverIdentities: tracker.reportedLeftoverIdentities,
  }
}

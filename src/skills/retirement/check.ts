import { type CommandScope } from '../../output/index.ts'
import {
  type DestinationOverlap,
  type PathValue,
  DestinationPlan,
} from '../../files/index.ts'
import {
  type SkillHost,
  type migrateSkillState,
  installRecords,
  matchingPin,
} from '../state/index.ts'
import { movedPackSources } from '../moved-sources.ts'
import { selectedSources } from '../kept-copy.ts'
import { type SkillRoute, decodeRoute, selectionRoot } from '../routes.ts'
import { sourceFolder, locateSource } from '../sources.ts'
import { type TargetAdvice } from '../sync-advice.ts'
import { type ObsoleteCopy, copyPin, planRetirement } from './retire.ts'
import {
  type SyncTargetMatch,
  type TargetCheckResult,
  targetChecker,
} from './targets.ts'
import { formatTargetError } from './target-errors.ts'

// Sync checks for doctor: targets and targetOf match scanned folders to
// selected sync routes, checkTarget runs sync's route, destination, and
// planTarget checks in sync's order, and retire plans retirement for an
// obsolete copy (reporting 'failed' on unreadable lock/route and blocked
// when an install check stops sync first).
type RetirementBlock = { requested: string; message: string }

export type RetirementCheck = {
  targetAdvice: TargetAdvice
  targets: (name: string) => ReadonlySet<string>
  targetOf: (copy: string) => SyncTargetMatch | undefined
  overlapError: (requested: string) => unknown
  routeOverlapError: (route: SkillRoute) => unknown
  markOverlapReported: () => void
  overlapReported: () => boolean
  checkTarget: (
    name: string,
    requested: string,
    files?: readonly { path: string }[],
  ) => TargetCheckResult
  sameFolder: (first: string, second: string) => boolean
  retire: (
    name: string,
    copy: string,
    requested?: string,
  ) =>
    | { copy: ObsoleteCopy; blocked?: RetirementBlock; missingBundle?: boolean }
    | { error: unknown; requested: string; blocked?: RetirementBlock }
    | 'failed'
    | undefined
}

export function retirementCheck(
  options: {
    root: PathValue
    state: ReturnType<typeof migrateSkillState>
    legacyPins: Record<string, { source: string } | undefined>
    active?: SkillHost[]
    profile: boolean
    overlap?: DestinationOverlap
    targetAdvice: TargetAdvice
    skillFiles?: (name: string) => readonly { path: string }[] | undefined
  } & CommandScope,
): RetirementCheck {
  const { root, scope, flags, state, legacyPins, skillFiles } = options
  const user = scope === 'user'
  const sources = selectedSources(root, user, state.pins, state.selections)
  const checker = targetChecker(options)
  let reportedOverlap = false

  const {
    hosts,
    requests,
    targets,
    targetOf,
    overlapError,
    routeOverlapError,
    checkTarget,
    sameFolder,
  } = checker

  // The message of the first install check that stops sync at any of the
  // skill's new folders, formatted the same way as the failing target line.
  const blocked = (name: string): RetirementBlock | undefined => {
    const files = skillFiles?.(name)

    for (const requested of requests(name)) {
      const checked = checkTarget(name, requested, files)

      if (checked.error !== undefined)
        return { requested, message: formatTargetError(name, checked, true) }
    }
  }

  const retire = (name: string, copy: string, requested?: string) => {
    const selection = state.selections[name]!
    const pin = matchingPin(state, name, selection)

    if (!pin) return 'failed' as const

    const installs = installRecords(state, name)
    const { machineHosts, skip } = hosts(name)

    if (skip) return

    // Doctor reports a route that sync cannot decode elsewhere, and sync
    // stops on it first. Once it is fixed, sync plans the skill's other
    // routes, so the scan checks them. A copy that no decodable route
    // matches may belong to the bad record and stays failed.
    let undecodable = false

    let changed:
      | {
          copy: ObsoleteCopy
          blocked?: RetirementBlock
          missingBundle?: boolean
        }
      | undefined

    for (const path of pin.paths ?? []) {
      let decoded: SkillRoute

      try {
        decoded = decodeRoute(root, scope, name, path)
      } catch {
        undecodable = true
        continue
      }

      const route = { ...path, ...decoded }

      const matches =
        requested !== undefined
          ? route.requested === requested && route.destination === copy
          : sameFolder(route.destination, copy)

      if (!matches) continue

      const stop = blocked(name)

      const overlap = routeOverlapError(route)

      if (overlap !== undefined)
        return { error: overlap, requested: route.requested, blocked: stop }

      let missingBundle = false

      try {
        const retired = planRetirement({
          root,
          scope,
          name,
          flags,
          route,
          pin: copyPin(pin, path),
          destinations: new DestinationPlan(root),
          machineHosts,
          local:
            installs?.some(
              ({ requested, destination }) =>
                requested === path.requested &&
                destination === path.destination,
            ) ?? false,
          source: sourceFolder(pin.source, (folder) =>
            locateSource(root.written, root, user, folder),
          ),
          sources,
          legacySource: legacyPins[name]?.source,
          catalogRoot: user ? selectionRoot(root, selection) : undefined,
          moved: movedPackSources({
            root: user ? selectionRoot(root, selection) : root.written,
            selection,
            skill: pin,
            records: installs,
            home: user ? root : undefined,
          }),
          onMissingBundle: () => {
            missingBundle = true
          },
        })

        if (!retired) return

        const result = { copy: retired, blocked: stop, missingBundle }

        // A folder scan needs the route that can act on the copy. Route
        // diagnostics pass the requested path and report changed routes.
        if (requested === undefined && retired.changedRoute) {
          changed ??= result
          continue
        }

        return result
      } catch (error) {
        return { error, requested: route.requested, blocked: stop }
      }
    }

    if (changed !== undefined) return changed
    if (undecodable) return 'failed' as const
  }

  return {
    targetAdvice: options.targetAdvice,
    targets,
    targetOf,
    overlapError,
    routeOverlapError,
    markOverlapReported: () => {
      reportedOverlap = true
    },
    overlapReported: () => reportedOverlap,
    checkTarget,
    sameFolder,
    retire,
  }
}

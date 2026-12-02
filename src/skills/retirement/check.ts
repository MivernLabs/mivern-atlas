import { basename, dirname, join } from 'node:path'
import {
  type PathValue,
  DestinationPlan,
  tryPhysicalPath,
} from '../../files/index.ts'
import { coverSkillDirs } from '../../hosts/index.ts'
import { errorMessage } from '../../errors/index.ts'
import {
  type SkillScope,
  type SkillHost,
  type SkillPin,
  type migrateSkillState,
  installRecords,
  matchingPin,
} from '../state/index.ts'
import { selectedSources } from '../kept-copy.ts'
import {
  type SkillRoute,
  decodeRoute,
  selectionRoot,
  skillRoute,
} from '../routes.ts'
import { sourceFolder, locateSource } from '../sources.ts'
import { syncHosts } from '../sync-hosts.ts'
import { planTarget } from '../install/index.ts'
import { movedPackSources } from '../moved-sources.ts'
import { type ObsoleteCopy, copyPin, planRetirement } from './retire.ts'

function physical(path: string): string {
  return (
    tryPhysicalPath(path) ??
    join(tryPhysicalPath(dirname(path)) ?? dirname(path), basename(path))
  )
}

// What sync's retirement does with a copy, from the same checks and records
// sync uses. targets gives the physical folders sync installs a skill into,
// so a copy that one of them leads to is not retired. retire gives the
// retirement sync plans for a copy, or undefined when sync would not plan
// one. failed means that sync cannot read the skill's lock or route, which
// doctor reports elsewhere. blocked holds the message of a check that stops
// sync before it retires anything, such as an unmanaged folder at a new
// destination.
export type RetirementCheck = {
  targets: (name: string) => ReadonlySet<string>
  retire: (
    name: string,
    copy: string,
  ) =>
    | { copy: ObsoleteCopy; blocked?: string }
    | { error: unknown; blocked?: string }
    | 'failed'
    | undefined
}

export function retirementCheck(options: {
  root: PathValue
  scope: SkillScope
  state: ReturnType<typeof migrateSkillState>
  legacyPins: Record<string, { source: string } | undefined>
  active?: SkillHost[]
  profile: boolean
}): RetirementCheck {
  const { root, scope, state, legacyPins, active, profile } = options
  const user = scope === 'user'
  const sources = selectedSources(root, user, state.pins, state.selections)

  const hosts = (name: string) =>
    syncHosts({
      name,
      selection: state.selections[name]!,
      installs: installRecords(state, name),
      active,
      profile,
    })

  // The folders sync installs the skill into for its hosts on this machine.
  const requests = (name: string) => {
    const planned = hosts(name)

    return planned.skip
      ? []
      : coverSkillDirs(planned.hosts, scope).map((dir) =>
          join(root.written, dir, name),
        )
  }

  const targets = (name: string) =>
    new Set(requests(name).map((requested) => physical(requested)))

  // The message of the first install check that stops sync, as planTarget
  // throws it for the skill's new folders.
  const blocked = (name: string, pin: SkillPin): string | undefined => {
    const selection = state.selections[name]!

    const moved = movedPackSources({
      root: user ? selectionRoot(root, selection) : root.written,
      selection,
      skill: pin,
      records: installRecords(state, name),
      home: user ? root : undefined,
    })

    for (const requested of requests(name)) {
      try {
        const { destination } = skillRoute(root, scope, requested)

        planTarget({
          target: destination,
          skill: { source: pin.source, revision: pin.revision, files: [] },
          sha256: pin.sha256,
          home: user ? root : undefined,
          legacySource: legacyPins[name]?.source,
          catalogRoot: user ? selectionRoot(root, selection) : undefined,
          moved,
        })
      } catch (error) {
        return errorMessage(error)
      }
    }
  }

  const retire = (name: string, copy: string) => {
    const selection = state.selections[name]!
    const pin = matchingPin(state, name, selection)

    if (!pin) return 'failed' as const

    const installs = installRecords(state, name)
    const { machineHosts, skip } = hosts(name)

    if (skip) return

    for (const path of pin.paths ?? []) {
      let decoded: SkillRoute

      try {
        decoded = decodeRoute(root, scope, name, path)
      } catch {
        // Doctor reports a route that sync cannot decode elsewhere.
        return 'failed' as const
      }

      const route = { ...path, ...decoded }

      if (physical(route.destination) !== physical(copy)) continue

      const stop = blocked(name, pin)

      try {
        const retired = planRetirement({
          root,
          scope,
          name,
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
        })

        return retired && { copy: retired, blocked: stop }
      } catch (error) {
        return { error, blocked: stop }
      }
    }
  }

  return { targets, retire }
}

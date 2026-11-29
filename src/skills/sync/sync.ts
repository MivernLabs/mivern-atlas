import { DestinationPlan, stat } from '../../files/index.ts'
import { detectHosts } from '../../hosts/index.ts'
import {
  SkillState,
  lockedPin,
  installRecords,
  migrateSkillState,
  type SkillScope,
  type Skill,
  type SkillPin,
  type SkillHost,
  type SkillSelection,
} from '../state/index.ts'
import { scopeDirectory, type SkillRoute, decodeRoute } from '../routes.ts'
import { personalManifest, locateSource, sourceFolder } from '../sources.ts'
import { syncHosts } from '../sync-hosts.ts'
import { selectedReaders } from '../readers.ts'
import { recoveryMessage, planRecovery } from '../recovery/index.ts'
import { planInstall, reserveRecoveryTargets } from '../install/index.ts'
import {
  publicationCandidate,
  planRetirement,
  obsoleteMessage,
} from '../retirement/index.ts'
import { selectedSources } from '../kept-copy.ts'
import { movedPackSources } from '../moved-sources.ts'
import { applySkillSync } from './apply.ts'
import { loadLockedSkill } from './locked-skill.ts'

export async function prepareSkillSync(
  root: string,
  scopeType: SkillScope,
  home?: string,
  offline = false,
) {
  const scope = scopeDirectory(root, scopeType, home)
  const ledger = new SkillState(scope, scopeType)
  const raw = ledger.read()
  const user = scopeType === 'user'
  const manifest = user ? personalManifest(scope) : undefined

  const active = user
    ? (manifest?.hosts ??
      detectHosts(scope.written, process.env.PATH ?? '', root, home))
    : undefined

  const state = migrateSkillState(
    raw,
    user ? scope : undefined,
    manifest !== undefined,
  )

  const migrationMessage = raw.foreignRoutes
    ? 'Skipped legacy skill paths outside this home.'
    : ''

  const skipped: { message: string; routes: SkillRoute[] }[] = []

  const installs: {
    name: string
    skill: Skill
    sha256: string
    pin: SkillPin
    text: string
    hosts: SkillHost[]
    machineHosts?: SkillHost[]
    catalogRoot?: string
    moved: ReadonlyMap<string, string>
  }[] = []

  // The first skill that cannot sync. Sync then changes no skill, and the
  // guidance sync reserves every recorded copy before it writes.
  let failure: { error: unknown } | undefined

  for (const [name, selection] of Object.entries(state.selections)) {
    try {
      await prepareCopy(name, selection)
    } catch (error) {
      failure = { error }

      break
    }
  }

  async function prepareCopy(name: string, selection: SkillSelection) {
    const pin = lockedPin(state, name, selection)

    const { hosts, machineHosts, skip } = syncHosts({
      name,
      selection,
      installs: installRecords(state, name),
      active,
      profile: manifest !== undefined,
    })

    if (skip) {
      skipped.push({
        message: skip,
        routes: (pin.paths ?? []).map((path) =>
          decodeRoute(scope, scopeType, name, path),
        ),
      })

      return
    }

    const { skill, sha256, text, sourceRoot } = await loadLockedSkill({
      root,
      scope,
      scopeType,
      ledger,
      name,
      selection,
      pin,
      offline,
    })

    installs.push({
      name,
      skill,
      sha256,
      pin,
      text,
      hosts,
      machineHosts,
      catalogRoot: user ? sourceRoot : undefined,
      moved: movedPackSources({
        root: sourceRoot,
        selection,
        skill,
        records: installRecords(state, name),
        home: user ? scope : undefined,
      }),
    })
  }

  function validate(destinations = new DestinationPlan(scope)) {
    if (failure) throw failure.error

    if (JSON.stringify(ledger.read()) !== JSON.stringify(raw)) {
      throw new Error(
        'Skill selections changed during sync. Rerun the command.',
      )
    }

    // Recovery and retirement keep a copy that is or holds the source of a
    // skill sync installs or of another selected skill.
    const loading = selectedSources(scope, user, state.pins, state.selections)

    for (const { name, skill } of installs) {
      const folder = sourceFolder(skill.source, (route) =>
        locateSource(root, scope, user, route),
      )

      loading.found(name, folder)
    }

    const recoveries = planRecovery(
      scope,
      scopeType,
      destinations,
      selectedReaders({
        root: scope,
        scope: scopeType,
        state,
        active,
        profile: manifest !== undefined,
      }),
      { loading },
    )

    for (const { routes } of skipped) {
      for (const route of routes) {
        if (stat(route.destination))
          destinations.add(route.requested, route.destination)
      }
    }

    const copies = installs.map((item) => ({
      ...item,
      plan: planInstall({
        root: scope,
        scope: scopeType,
        selected: item.hosts,
        name: item.name,
        skill: item.skill,
        sha256: item.sha256,
        previous: item.pin,
        installs: installRecords(state, item.name),
        recoveries,
        destinations,
        machineHosts: item.machineHosts,
        legacySource: raw.pins[item.name]?.source,
        catalogRoot: item.catalogRoot,
        moved: item.moved,
        adoptRecorded: true,
        sources: loading,
      }),
    }))

    const retiredPublications = recoveries.flatMap((entry) => {
      if (Object.hasOwn(state.selections, entry.transaction.name)) return []

      const candidate = publicationCandidate(entry)

      if (!candidate) return []

      const retired = planRetirement({
        root: scope,
        scope: scopeType,
        name: entry.transaction.name,
        ...candidate,
        destinations,
        machineHosts: active,
        sources: loading,
      })

      return retired ? [retired] : []
    })

    reserveRecoveryTargets(
      recoveries,
      copies.map(({ plan }) => plan),
      destinations,
    )

    return { recoveries, copies, retiredPublications, sources: loading }
  }

  return {
    // Adds the recorded route of every skill copy to destinations, so a
    // guidance file that leads into a copy stops the sync while no skill
    // syncs. A route that validate already planned stays as it is.
    reserve(destinations: DestinationPlan) {
      const names = new Set([
        ...Object.keys(state.pins),
        ...Object.keys(state.installs ?? {}),
      ])

      for (const name of names) {
        const pin = Object.hasOwn(state.pins, name)
          ? state.pins[name]
          : undefined

        for (const path of [
          ...(pin?.paths ?? []),
          ...(installRecords(state, name) ?? []),
        ]) {
          const route = decodeRoute(scope, scopeType, name, path)
          destinations.reserve(route.requested, route.destination)
        }
      }
    },
    preview(prepared: ReturnType<typeof validate>) {
      return [
        migrationMessage,
        ...skipped.map(({ message }) => message),
        ...prepared.recoveries.map((entry) => recoveryMessage(entry, true)),
        ...prepared.copies.flatMap(({ plan }) => [
          plan.summary,
          ...plan.obsolete.map((copy) => obsoleteMessage(copy, true)),
        ]),
        ...prepared.retiredPublications.map((copy) =>
          obsoleteMessage(copy, true),
        ),
      ]
        .filter(Boolean)
        .join('\n')
    },
    withWrite<T>(action: () => Promise<T>) {
      return ledger.withWrite(action)
    },
    validate,
    // afterRemove lets tests interrupt the retirement of a copy.
    apply(
      prepared: ReturnType<typeof validate>,
      hooks: { afterRemove?: (file: string) => void } = {},
    ) {
      return applySkillSync({
        scope,
        scopeType,
        ledger,
        raw,
        state,
        prepared,
        hooks,
        migrationMessage,
        skipped,
      })
    },
  }
}

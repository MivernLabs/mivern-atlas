import {
  type CommandScope,
  toned,
  type OnProgress,
  type OutputLine,
} from '../../output/index.ts'
import { DestinationPlan, stat, UnsafeDestination } from '../../files/index.ts'
import { detectHosts } from '../../hosts/index.ts'
import { checkGithubInterrupt } from '../../github/index.ts'
import {
  SkillState,
  lockedPin,
  installRecords,
  migrateSkillState,
  type Skill,
  type SkillPin,
  type SkillHost,
} from '../state/index.ts'
import { checkJournalReadAccess } from '../transactions.ts'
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
import { type ReadSkillPaths } from '../protected-paths.ts'
import { applySkillSync } from './apply.ts'
import { loadLockedSkill } from './locked-skill.ts'
import { type SkillFailure, SkillSyncFailure } from './failure.ts'

export async function prepareSkillSync(
  root: string,
  command: CommandScope,
  home?: string,
  offline = false,
  onProgress?: OnProgress,
) {
  const { scope: scopeType, flags } = command
  const scope = scopeDirectory(root, scopeType, home)
  const ledger = new SkillState(scope, scopeType)
  const raw = ledger.read()
  const user = scopeType === 'user'
  const manifest = user ? personalManifest(scope) : undefined

  checkJournalReadAccess(scope)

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
    ? toned('warning', 'Skipped legacy skill paths outside this home.')
    : ''

  const skipped: { message: OutputLine; routes: SkillRoute[] }[] = []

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

  const failures: SkillFailure[] = []

  // A skill that fails to load is collected, so sync can still write
  // guidance. Ctrl+C still ends the command.
  for (const [name, selection] of Object.entries(state.selections)) {
    try {
      const install = await loadSelection(name, selection)

      if (install) installs.push(install)
    } catch (error) {
      checkGithubInterrupt()
      failures.push({ name, error })
    }
  }

  async function loadSelection(
    name: string,
    selection: (typeof state.selections)[string],
  ) {
    const pin = lockedPin(state, name, selection, flags)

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

      return undefined
    }

    const { skill, sha256, text, sourceRoot } = await loadLockedSkill({
      root,
      scope,
      scopeType,
      flags,
      ledger,
      name,
      selection,
      pin,
      offline,
      onProgress,
    })

    return {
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
    }
  }

  function validate(destinations = new DestinationPlan(scope)) {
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
      command,
      destinations,
      selectedReaders({
        root: scope,
        scope: scopeType,
        state,
        active,
        profile: manifest !== undefined,
      }),
      { state, loading },
    )

    for (const { routes } of skipped) {
      for (const route of routes) {
        if (stat(route.destination))
          destinations.add(route.requested, route.destination)
      }
    }

    // A failed load ends planning after recovery's checks, so a journal that
    // recovery refuses still stops the whole command. Planning writes nothing.
    if (failures.length > 0) throw new SkillSyncFailure(failures)

    const copies = installs.map((item) => ({
      ...item,
      plan: planSkill(item.name, () =>
        planInstall({
          root: scope,
          scope: scopeType,
          flags,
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
      ),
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
    preview(prepared: ReturnType<typeof validate>): OutputLine[] {
      return [
        migrationMessage,
        ...skipped.map(({ message }) => message),
        ...prepared.recoveries.map((entry) =>
          recoveryMessage(entry, true, flags),
        ),
        ...prepared.copies.flatMap(({ plan }) => [
          ...plan.summary,
          ...plan.obsolete.map((copy) => obsoleteMessage(copy, true)),
        ]),
        ...prepared.retiredPublications.map((copy) =>
          obsoleteMessage(copy, true),
        ),
      ].filter(Boolean)
    },
    withWrite<T>(action: (skillPaths: ReadSkillPaths) => Promise<T>) {
      return ledger.withWrite(flags, action)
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
        flags,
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

// A skill plan that fails ends skill planning. An unsafe destination still
// stops the whole command, because guidance may lead into that path.
function planSkill<T>(name: string, plan: () => T): T {
  try {
    return plan()
  } catch (error) {
    if (error instanceof UnsafeDestination) throw error

    throw new SkillSyncFailure([{ name, error }])
  }
}

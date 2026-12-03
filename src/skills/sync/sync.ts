import {
  type CommandScope,
  toned,
  type OnProgress,
  type OutputLine,
} from '../../output/index.ts'
import { DestinationPlan, UnsafeDestination, stat } from '../../files/index.ts'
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
import { checkJournalReadAccess } from '../transactions/index.ts'
import { scopeDirectory, type SkillRoute, decodeRoute } from '../routes.ts'
import { personalManifest, locateSource, sourceFolder } from '../sources.ts'
import { syncHosts } from '../sync-hosts.ts'
import { selectedReaders } from '../readers.ts'
import { recoveryMessage, planRecovery } from '../recovery/index.ts'
import { planInstall, reserveRecoveryTargets } from '../install/index.ts'
import {
  planRetiredPublications,
  obsoleteMessage,
} from '../retirement/index.ts'
import { MissingSkillCatalog } from '../local-catalog.ts'
import { selectedSources } from '../kept-copy.ts'
import { movedPackSources } from '../moved-sources.ts'
import { errorCode, unresolvedMessage } from '../path-forms.ts'
import { type ReadSkillPaths } from '../protected-paths.ts'
import { applySkillSync } from './apply.ts'
import { loadLockedSkill } from './locked-skill.ts'
import {
  type SkillFailure,
  explainUnpinnedSources,
  planSkill,
} from './failure.ts'

export async function prepareSkillSync(
  root: string,
  command: CommandScope & { dryRun?: boolean },
  home?: string,
  offline = false,
  onProgress?: OnProgress,
) {
  const { scope: scopeType, flags } = command
  const scope = scopeDirectory(root, scopeType, home)
  const ledger = new SkillState(scope, scopeType)
  const raw = ledger.read()
  const user = scopeType === 'user'
  const manifest = user ? personalManifest(scope).manifest : undefined

  checkJournalReadAccess(scope, scopeType)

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

  // Sync can write guidance after a skill load fails. Ctrl+C ends the command.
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

    // Recovery and retirement keep copies that hold selected skill sources.
    const loading = selectedSources(scope, user, state.pins, state.selections)

    for (const { name, skill } of installs) {
      const folder = sourceFolder(skill.source, (route) =>
        locateSource(root, scope, user, route),
      )

      loading.found(name, folder)
    }

    for (const { error } of failures) {
      if (error instanceof MissingSkillCatalog) loading.add(error.folder)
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

    const unreadablePaths = new Map<string, string>()

    for (const { routes } of skipped) {
      for (const { requested, destination } of routes) {
        let entry: ReturnType<typeof stat>

        try {
          entry = stat(destination)
        } catch (error) {
          const code = errorCode(error)

          if (code === undefined) throw error

          const message = unresolvedMessage(destination, code)

          if (failures.length === 0) {
            throw new UnsafeDestination(message, { cause: error })
          }

          unreadablePaths.set(destination, message)

          continue
        }

        if (entry) destinations.add(requested, destination)
      }
    }

    // Recovery and skipped destination checks can still stop the whole command.
    if (failures.length > 0) {
      throw explainUnpinnedSources(failures, {
        root: scope,
        command,
        state,
        sources: loading,
        recoveries,
        unreadablePaths,
      })
    }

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
          dryRun: command.dryRun,
          sources: loading,
        }),
      ),
    }))

    const retiredPublications = planRetiredPublications({
      root: scope,
      command,
      recoveries,
      selections: state.selections,
      destinations,
      machineHosts: active,
      sources: loading,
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
    withWrite<T>(
      warned: Set<string>,
      action: (skillPaths: ReadSkillPaths) => Promise<T>,
    ) {
      return ledger.withWrite(flags, warned, action)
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

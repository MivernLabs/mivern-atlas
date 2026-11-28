// This file stays above 300 lines because prepareSkillSync is one closure over the state it read, which validate and apply share.
import { DestinationPlan, stat } from '../files/index.ts'
import { detectHosts } from '../hosts/index.ts'
import { loadSkill } from './load.ts'
import {
  SkillState,
  lockedPin,
  installRecords,
  migrateSkillState,
  type SkillScope,
  type Skill,
  type SkillPin,
  type SkillHost,
} from './state/index.ts'
import {
  scopeDirectory,
  type SkillRoute,
  decodeRoute,
  selectionRoot,
} from './routes.ts'
import {
  personalManifest,
  sameSkillSource,
  locateSource,
  sourceFolder,
} from './sources.ts'
import { syncHosts } from './sync-hosts.ts'
import { selectedReaders } from './readers.ts'
import { digest, skillName } from './resources.ts'
import { planRecovery, recoveryMessage, recoverSkills } from './recovery.ts'
import { planInstall, reserveRecoveryTargets } from './install-plan.ts'
import {
  publicationCandidate,
  planRetirement,
  obsoleteMessage,
  removeObsolete,
} from './retire.ts'
import { applyInstall } from './publish.ts'
import { selectedSources } from './kept-copy.ts'
import { finishTransactions } from './transactions.ts'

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
  }[] = []

  for (const [name, selection] of Object.entries(state.selections)) {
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

      continue
    }

    const cached = ledger.cached(pin)

    if (!cached && offline && pin.source.startsWith('github:')) {
      throw new Error(
        `No verified cached copy of skill "${name}". Run atlas sync online first.`,
      )
    }

    const sourceRoot = user ? selectionRoot(scope, selection) : root

    const loaded =
      cached ??
      (await loadSkill(
        sourceRoot,
        selection.request,
        {
          scope: scopeType,
          hosts: selection.hosts,
          name: selection.name,
          ref: selection.ref,
          path: selection.path,
        },
        user ? scope : undefined,
      ))

    // A source recorded under another spelling of the same place is the same source. Keep the recorded spelling.
    const skill =
      loaded.source !== pin.source &&
      sameSkillSource(pin.source, loaded.source, (route) =>
        locateSource(root, scope, user, route),
      )
        ? { ...loaded, source: pin.source }
        : loaded

    const sha256 = digest(skill.files)

    if (
      skillName(skill.files) !== name ||
      skill.source !== pin.source ||
      skill.revision !== pin.revision ||
      sha256 !== pin.sha256
    ) {
      throw new Error(
        `Skill "${name}" differs from its lock. Restore the pinned source or rerun atlas skill add to select a new version.`,
      )
    }

    const { pin: fetched, text } = ledger.encode(skill, sha256, selection)

    if (fetched.cache !== pin.cache)
      throw new Error(
        `Skill "${name}" resources differ from the locked bundle.`,
      )

    installs.push({
      name,
      skill,
      sha256,
      pin,
      text,
      hosts,
      machineHosts,
      catalogRoot: user ? sourceRoot : undefined,
    })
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

    for (const { skill } of installs) {
      const folder = sourceFolder(skill.source, (route) =>
        locateSource(root, scope, user, route),
      )

      if (folder !== undefined) loading.add(folder)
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
      const recovered = recoverSkills(scope, scopeType, prepared.recoveries)

      const completed = prepared.copies.flatMap(
        ({ plan, name, skill, sha256, pin, text }) => {
          ledger.cache(pin, text)

          return applyInstall({
            root: scope,
            scope: scopeType,
            plan,
            name,
            skill,
            sha256,
          })
        },
      )

      const obsolete = prepared.copies.flatMap(({ plan }) =>
        removeObsolete(scope, scopeType, plan, hooks.afterRemove),
      )

      obsolete.push(
        ...removeObsolete(scope, scopeType, {
          items: [],
          obsolete: prepared.retiredPublications,
          sources: prepared.sources,
        }),
      )

      const pins = { ...state.pins }
      const records = { ...state.installs }

      for (const { name, pin, plan } of prepared.copies) {
        pins[name] = { ...pin, paths: plan.paths }
        records[name] = plan.paths
      }

      // A skipped personal selection keeps its install records, and the lock
      // keeps the routes an older version listed while their copies exist.
      const next = {
        selections: state.selections,
        pins,
        installs: records,
        lockRoutes: state.lockRoutes,
      }

      const changed =
        raw.legacyRoutes ||
        JSON.stringify(pins) !== JSON.stringify(raw.pins) ||
        JSON.stringify(records) !== JSON.stringify(raw.installs)

      if (JSON.stringify(state.selections) !== JSON.stringify(raw.selections))
        ledger.write(next)
      else if (changed) ledger.writePins(next)

      finishTransactions(
        scope,
        completed,
        prepared.recoveries.filter(
          ({ transaction, adopted }) =>
            !adopted || Object.hasOwn(state.selections, transaction.name),
        ),
      )

      return [
        migrationMessage,
        ...skipped.map(({ message }) => message),
        ...recovered,
        ...prepared.copies.map(({ plan }) => plan.summary),
        ...obsolete,
      ]
        .filter(Boolean)
        .join('\n')
    },
  }
}

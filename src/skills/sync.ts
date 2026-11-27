import {
  SkillState,
  selectionDigest,
  personalSelection,
  personalSkillSource,
  type SkillScope,
  type Skill,
  type SkillPin,
  type SkillHost,
} from './state/index.ts'
import { type PathValue, DestinationPlan, stat } from '../files/index.ts'
import {
  scopeDirectory,
  type SkillRoute,
  decodeRoute,
  selectionRoot,
} from './routes.ts'
import {
  personalManifest,
  inactiveSkill,
  loadSkill,
  sameSkillSource,
  locateSource,
} from './sources.ts'
import { detectHosts } from '../hosts/index.ts'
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
import { finishTransactions } from './transactions.ts'

export function migrateSkillState(
  raw: ReturnType<SkillState['read']>,
  home?: PathValue,
  hasProfile = false,
) {
  if (home === undefined) return raw
  const selections = { ...raw.selections }
  const pins = { ...raw.pins }
  for (const [name, selection] of Object.entries(selections)) {
    const pin = Object.hasOwn(pins, name) ? pins[name] : undefined
    if (!pin || pin.selection !== selectionDigest(selection)) continue
    const migrated = personalSelection(home, selection)
    if (hasProfile && !migrated.fixedHosts) migrated.hosts = []
    selections[name] = migrated
    pins[name] = {
      ...pin,
      source: personalSkillSource(home, pin.source, selection.from),
      selection: selectionDigest(migrated),
    }
  }
  return { ...raw, selections, pins }
}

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
    const pin = Object.hasOwn(state.pins, name) ? state.pins[name] : undefined
    if (!pin || pin.selection !== selectionDigest(selection)) {
      throw new Error(
        `Missing or stale lock for skill "${name}". Rerun atlas skill add with its pinned source.`,
      )
    }
    const skip = inactiveSkill(name, selection, active)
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
    const selectionIsPortable =
      user && (manifest !== undefined || selection.hosts.length === 0)
    const selectedHosts = selectionIsPortable ? active! : selection.hosts
    const selected =
      selection.fixedHosts && active
        ? active.filter((id) => selection.hosts.includes(id))
        : selectedHosts
    installs.push({
      name,
      skill,
      sha256,
      pin,
      text,
      hosts: selected,
      machineHosts:
        selectionIsPortable || selection.fixedHosts ? active : undefined,
      catalogRoot: user ? sourceRoot : undefined,
    })
  }

  function validate(destinations = new DestinationPlan(scope)) {
    if (JSON.stringify(ledger.read()) !== JSON.stringify(raw)) {
      throw new Error(
        'Skill selections changed during sync. Rerun the command.',
      )
    }
    const recoveries = planRecovery(scope, scopeType, destinations)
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
        recoveries,
        destinations,
        machineHosts: item.machineHosts,
        legacySource: raw.pins[item.name]?.source,
        catalogRoot: item.catalogRoot,
        adoptRecorded: true,
      }),
    }))
    const retiredPublications = recoveries.flatMap((entry) => {
      if (Object.hasOwn(state.selections, entry.transaction.name)) return []
      const candidate = publicationCandidate(entry)
      if (!candidate) return []
      const retired = planRetirement({
        root: scope,
        scope: scopeType,
        ...candidate,
        destinations,
        machineHosts: active,
      })
      return retired ? [retired] : []
    })
    reserveRecoveryTargets(
      recoveries,
      copies.map(({ plan }) => plan),
      destinations,
    )
    return { recoveries, copies, retiredPublications }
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
    apply(prepared: ReturnType<typeof validate>) {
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
        removeObsolete(scope, scopeType, plan),
      )
      obsolete.push(
        ...removeObsolete(scope, scopeType, {
          items: [],
          obsolete: prepared.retiredPublications,
        }),
      )
      const pins = { ...state.pins }
      for (const { name, pin, plan } of prepared.copies)
        pins[name] = { ...pin, paths: plan.paths }
      if (JSON.stringify(state.selections) !== JSON.stringify(raw.selections))
        ledger.write({ selections: state.selections, pins })
      else if (
        raw.legacyRoutes ||
        JSON.stringify(pins) !== JSON.stringify(raw.pins)
      )
        ledger.writePins(pins, state.selections)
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

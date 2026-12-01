import { basename, dirname, join } from 'node:path'
import {
  type PathValue,
  tryPathValue,
  tryPhysicalPath,
} from '../files/index.ts'
import { errorMessage } from '../errors/index.ts'
import { userHome } from '../hosts/index.ts'
import {
  type InstallPath,
  type SkillPin,
  type SkillScope,
  SkillState,
  migrateSkillState,
} from './state/index.ts'
import { type SkillRoute, decodeRoute, scopeDirectory } from './routes.ts'
import { type CheckedJournal, readJournals } from './recovery/journals.ts'
import { stageRoute } from './recovery/checks.ts'
import { fallbackForms, pathForms } from './path-forms.ts'
import { marker } from './resources.ts'

// The skill paths of a scope that guidance must never reach: every recorded
// copy path and every path an unfinished journal names, each as Atlas wrote
// it and as it resolves now. Only readProtectedSkillPaths builds one, so a
// guidance writer cannot pass a list it made up.
export class ProtectedSkillPaths {
  // A private field makes the type nominal.
  readonly #paths: readonly string[]
  readonly #home: readonly string[]

  constructor(paths: Iterable<string>, home: readonly string[]) {
    this.#paths = [...new Set(paths)]
    this.#home = home
  }

  get paths(): readonly string[] {
    return this.#paths
  }

  // The ownership file in every copy, which marks a copy that this scope
  // never recorded, such as one that a project installed.
  get marker(): string {
    return marker
  }

  // The forms of the home, where the search for that file stops. A copy
  // never holds the home, and a folder above it can be an automount point
  // that a lookup would mount.
  get home(): readonly string[] {
    return this.#home
  }
}

export type ReadSkillPaths = () => ProtectedSkillPaths

// Every recorded route entry across installs, lock routes and pins, for any
// skill name, selected or not. Sync resolves each of these before writing
// guidance, so doctor checks the same set.
export function recordedSkillEntries(state: {
  pins: Record<string, SkillPin>
  installs?: Record<string, InstallPath[]>
  lockRoutes?: Record<string, InstallPath[]>
}): { name: string; record: InstallPath }[] {
  const { pins, installs = {}, lockRoutes = {} } = state

  const names = new Set([
    ...Object.keys(pins),
    ...Object.keys(installs),
    ...Object.keys(lockRoutes),
  ])

  const entries: { name: string; record: InstallPath }[] = []

  for (const name of names) {
    const routes: InstallPath[] = [
      ...(Object.hasOwn(installs, name) ? installs[name]! : []),
      ...(Object.hasOwn(lockRoutes, name) ? lockRoutes[name]! : []),
      ...((Object.hasOwn(pins, name) ? pins[name]!.paths : undefined) ?? []),
    ]

    for (const record of routes) entries.push({ name, record })
  }

  return entries
}

// Resolves both forms of a recorded skill route, as sync's guidance check
// requires before it writes.
export function recordedRouteForms(route: SkillRoute): string[] {
  return [...pathForms(route.requested), ...pathForms(route.destination)]
}

// Every recorded skill route indexed by each path form it names, resolved
// through its parent folder so an unsearchable copy folder still matches.
export function recordedCopyRoutes(
  root: PathValue,
  scope: SkillScope,
  state: {
    pins: Record<string, SkillPin>
    installs?: Record<string, InstallPath[]>
    lockRoutes?: Record<string, InstallPath[]>
  },
): Map<string, SkillRoute[]> {
  const routes = new Map<string, SkillRoute[]>()

  const add = (key: string, route: SkillRoute) => {
    const list = routes.get(key)

    if (list) list.push(route)
    else routes.set(key, [route])
  }

  for (const { name, record } of recordedSkillEntries(state)) {
    try {
      const route = decodeRoute(root, scope, name, record)

      for (const path of [route.requested, route.destination]) {
        add(path, route)
        const parent = dirname(path)
        add(join(tryPhysicalPath(parent) ?? parent, basename(path)), route)
      }
    } catch {
      // Invalid routes are reported when checked directly.
    }
  }

  return routes
}

// Runs sync's guidance route resolution on any recorded route matching the
// copy folder and returns sync's message when resolution fails.
export function recordedRouteFailure(
  recordedRoutes: ReadonlyMap<string, SkillRoute[]>,
  ...keys: string[]
): string | undefined {
  const checked = new Set<SkillRoute>()

  for (const key of keys) {
    for (const route of recordedRoutes.get(key) ?? []) {
      if (checked.has(route)) continue

      checked.add(route)

      try {
        recordedRouteForms(route)
      } catch (error) {
        return errorMessage(error)
      }
    }
  }
}

// Reads the records and journals again, so the caller holds the skill lock
// for the set to stay true until it writes. Dry runs call it without the lock.
export function readProtectedSkillPaths(
  root: PathValue,
  scope: SkillScope,
): ProtectedSkillPaths {
  const user = scope === 'user'

  const state = migrateSkillState(
    new SkillState(root, scope).read(),
    user ? root : undefined,
  )

  const paths: string[] = []

  // Journals come first, so a journal that recovery rejects stops the write
  // with recovery's message, which names the step that fixes its route.
  for (const journal of readJournals(root, scope)) {
    const forms = droppedOnly(journal) ? fallbackForms : pathForms
    // Recovery also reaches the staging folder through the host's spelling,
    // which leads elsewhere once the user moves a linked host folder.
    const hosted = stageRoute(journal.route, journal.staging).requested

    for (const path of [
      journal.route.requested,
      journal.route.destination,
      journal.staging,
      journal.backup,
      hosted,
      join(hosted, 'previous'),
    ])
      paths.push(...forms(path))
  }

  for (const { name, record } of recordedSkillEntries(state)) {
    const route = decodeRoute(root, scope, name, record)
    paths.push(...recordedRouteForms(route))
  }

  // A project command takes no --home, so its home is the user's.
  const home = user ? root : tryPathValue(userHome())

  return new ProtectedSkillPaths(
    paths,
    home === undefined ? [] : [...new Set([home.written, home.resolved])],
  )
}

// The same set for a scope that a project command names by its folder.
export function readScopeSkillPaths(
  root: string,
  scope: SkillScope,
  home: string | undefined,
): ProtectedSkillPaths {
  return readProtectedSkillPaths(scopeDirectory(root, scope, home), scope)
}

// Recovery only drops a journal that never recorded its staging folder or
// whose staging folder came with a copy, and sync then runs normally even
// when it cannot read that folder. Such a path keeps its recorded form and
// the forms of the deepest folder above it that resolves, including the
// path that a broken link there leads to. A guidance path
// that leads through the folder Atlas cannot resolve fails its own write
// check. A folder reached only through that folder stays unprotected, and it
// is the user's, because recovery never touches it. Unlike onlyDropped,
// which decides whether recovery checks a route, this counts removal
// journals too, because recovery also only drops a removal without a
// staging identity or with a copied staging folder.
function droppedOnly({ transaction, copied }: CheckedJournal) {
  return (transaction.identity === undefined && !transaction.adoption) || copied
}

import { join } from 'node:path'
import { type CommandScope } from '../output/index.ts'
import { type PathValue, tryPathValue } from '../files/index.ts'
import { userHome } from '../hosts/index.ts'
import {
  type InstallPath,
  type SkillPin,
  SkillState,
  migrateSkillState,
} from './state/index.ts'
import { type SkillRoute, decodeRoute, scopeDirectory } from './routes.ts'
import { type CheckedJournal, readJournals } from './recovery/journals.ts'
import { stageRoute } from './recovery/checks.ts'
import { fallbackForms, pathForms, walkPathForms } from './path-forms.ts'
import { checkKernelLinkLimit } from './link-limits.ts'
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
  const requested = walkPathForms(route.requested)
  const destination = walkPathForms(route.destination)

  checkKernelLinkLimit(route.requested, requested)
  checkKernelLinkLimit(route.destination, destination)

  return [...requested.forms, ...destination.forms]
}

// Reads the records and journals again, so the caller holds the skill lock
// for the set to stay true until it writes. Dry runs call it without the lock.
// command gives the scope and the flags that recovery's steps repeat.
export function readProtectedSkillPaths(
  root: PathValue,
  command: CommandScope,
): ProtectedSkillPaths {
  const { scope } = command
  const user = scope === 'user'

  const state = migrateSkillState(
    new SkillState(root, scope).read(),
    user ? root : undefined,
  )

  const paths: string[] = []

  // Journals come first, so a journal that recovery rejects stops the write
  // with recovery's message, which names the step that fixes its route.
  for (const journal of readJournals(root, command, state)) {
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
  command: CommandScope,
  home: string | undefined,
): ProtectedSkillPaths {
  return readProtectedSkillPaths(
    scopeDirectory(root, command.scope, home),
    command,
  )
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

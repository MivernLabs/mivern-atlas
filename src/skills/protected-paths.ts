import { lstatSync, readlinkSync, realpathSync } from 'node:fs'
import {
  basename,
  dirname,
  join,
  parse,
  relative,
  resolve,
  sep,
} from 'node:path'
import {
  type PathValue,
  physicalPath,
  portablePath,
  UnsafeDestination,
} from '../files/index.ts'
import {
  type InstallPath,
  type SkillScope,
  SkillState,
  migrateSkillState,
} from './state/index.ts'
import { decodeRoute, scopeDirectory } from './routes.ts'
import { type CheckedJournal, readJournals } from './recovery/journals.ts'
import { stageRoute } from './recovery/checks.ts'

// The skill paths of a scope that guidance must never reach: every recorded
// copy path and every path an unfinished journal names, each as Atlas wrote
// it and as it resolves now. Only readProtectedSkillPaths builds one, so a
// guidance writer cannot pass a list it made up.
export class ProtectedSkillPaths {
  // A private field makes the type nominal.
  readonly #paths: readonly string[]

  constructor(paths: Iterable<string>) {
    this.#paths = [...new Set(paths)]
  }

  get paths(): readonly string[] {
    return this.#paths
  }
}

export type ReadSkillPaths = () => ProtectedSkillPaths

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

  const { pins, installs = {}, lockRoutes = {} } = state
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

  const names = new Set([
    ...Object.keys(pins),
    ...Object.keys(installs),
    ...Object.keys(lockRoutes),
  ])

  for (const name of names) {
    const routes: InstallPath[] = [
      ...(Object.hasOwn(installs, name) ? installs[name]! : []),
      ...(Object.hasOwn(lockRoutes, name) ? lockRoutes[name]! : []),
      ...((Object.hasOwn(pins, name) ? pins[name]!.paths : undefined) ?? []),
    ]

    for (const recorded of routes) {
      const route = decodeRoute(root, scope, name, recorded)
      paths.push(...pathForms(route.requested), ...pathForms(route.destination))
    }
  }

  return new ProtectedSkillPaths(paths)
}

// The same set for a scope that a project command names by its folder.
export function readScopeSkillPaths(
  root: string,
  scope: SkillScope,
  home: string | undefined,
): ProtectedSkillPaths {
  return readProtectedSkillPaths(scopeDirectory(root, scope, home), scope)
}

// A path as recorded and as it resolves through today's links. A path that
// Atlas cannot resolve for another reason, such as a folder it may not
// search, may lead into a copy, so it stops the write instead of counting
// as no path.
function pathForms(path: string): string[] {
  try {
    return resolvedForms(path)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code

    if (code === undefined) throw error

    throw new UnsafeDestination(unresolvedMessage(path, code), { cause: error })
  }
}

// A link that leads to a missing path does not stop the write, so recovery
// can still finish a removal whose copy path the user replaced with such a
// link. The forms then hold the link and the path it leads to, each with the
// rest of the path below it, so guidance that would create that path is
// refused. Any other error, and a chain of more than 40 links, propagates.
function resolvedForms(path: string, hops = 0): string[] {
  let physical: string

  try {
    physical = physicalPath(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error

    const link = danglingLink(path)

    if (link === undefined) throw error

    if (hops >= maxLinkHops)
      throw Object.assign(new Error(`Too many links at ${path}`), {
        code: 'ELOOP',
      })

    const rest = relative(link, path)
    const folder = physicalPath(dirname(link))
    const target = join(resolve(folder, readlinkSync(link)), rest)

    return [
      path,
      join(folder, basename(link), rest),
      ...resolvedForms(target, hops + 1),
    ]
  }

  return physical === path ? [path] : [path, physical]
}

const maxLinkHops = 40

// The first link along the path whose target is missing.
function danglingLink(path: string): string | undefined {
  const { root } = parse(path)
  let current = root

  for (const part of relative(root, path).split(sep)) {
    current = join(current, part)
    const entry = lstatSync(current, { throwIfNoEntry: false })

    if (!entry) return undefined
    if (!entry.isSymbolicLink()) continue

    try {
      realpathSync(current)
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return current

      throw error
    }
  }

  return undefined
}

// Recovery only drops a journal that never recorded its staging folder or
// whose staging folder came with a copy, and sync then runs normally even
// when it cannot read that folder. Such a path keeps its recorded form and
// the form of the deepest folder above it that resolves. A guidance path
// that leads through the folder Atlas cannot resolve fails its own write
// check. A folder reached only through that folder stays unprotected, and it
// is the user's, because recovery never touches it. Unlike onlyDropped,
// which decides whether recovery checks a route, this counts removal
// journals too, because recovery also only drops a removal without a
// staging identity or with a copied staging folder.
function droppedOnly({ transaction, copied }: CheckedJournal) {
  return (transaction.identity === undefined && !transaction.adoption) || copied
}

function fallbackForms(path: string): string[] {
  let base = path

  for (;;) {
    try {
      const below = relative(base, path)

      return [path, ...resolvedForms(base).map((form) => join(form, below))]
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === undefined) throw error
      if (dirname(base) === base) return [path]

      base = dirname(base)
    }
  }
}

function unresolvedMessage(path: string, code: string) {
  const shown = portablePath(path)

  if (code === 'EACCES' || code === 'EPERM')
    return `Atlas cannot resolve skill path ${shown} (${code}). Give Atlas access to every folder along that path, then rerun.`

  if (code === 'ELOOP')
    return `Atlas cannot resolve skill path ${shown} (ELOOP). A link along that path leads back to itself. Fix or remove the link, then rerun.`

  return `Atlas cannot resolve skill path ${shown} (${code}). Check each link and folder along that path, then rerun.`
}

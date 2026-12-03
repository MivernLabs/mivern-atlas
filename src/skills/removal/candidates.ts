import { join, dirname } from 'node:path'
import { type PathValue } from '../../files/index.ts'
import { coverSkillDirs, detectHosts } from '../../hosts/index.ts'
import {
  type SkillScope,
  type SkillHost,
  type SkillSelection,
  type InstallPath,
  type SkillState,
  migrateSkillState,
} from '../state/index.ts'
import { personalManifest } from '../sources.ts'
import { type Readers, selectedReaders } from '../readers.ts'
import { type SkillRoute, decodeRoute, skillRoute } from '../routes.ts'
import { hasLocalEdits } from '../ownership.ts'
import { UnsupportedSkillResource } from '../resources.ts'
import { type RemoveOptions } from './plan.ts'

// A copy skill remove considers. recorded is the first route that names its
// destination. machine is this machine's install record for it, the only
// record that can say what Atlas did with the folder here.
export type Copy = SkillRoute & {
  dir: string
  recorded?: InstallPath
  machine?: InstallPath
}

// The recorded copies and the copies sync would install now, by destination.
// The first record for a destination wins.
export function copyCandidates(options: {
  scope: PathValue
  scopeType: SkillScope
  name: string
  paths: InstallPath[]
  installs: InstallPath[]
  current: SkillHost[]
}): Copy[] {
  const { scope, scopeType, name, paths, installs, current } = options
  const copies = new Map<string, Copy>()

  const decode = (path: InstallPath) =>
    decodeRoute(scope, scopeType, name, path)

  const machine = (route: SkillRoute) =>
    installs.find((path) => decode(path).destination === route.destination)

  for (const path of paths) {
    const route = decode(path)

    if (!copies.has(route.destination))
      copies.set(route.destination, {
        ...route,
        dir: dirname(path.requested),
        recorded: path,
        machine: machine(route),
      })
  }

  for (const dir of coverSkillDirs(current, scopeType)) {
    const route = skillRoute(scope, scopeType, join(scope.written, dir, name))

    if (!copies.has(route.destination))
      copies.set(route.destination, { ...route, dir, machine: machine(route) })
  }

  return [...copies.values()]
}

// The hosts that keep the selection, or undefined when the whole skill goes,
// the requested hosts the selection names and those it does not name.
// Explicit personal hosts and project hosts are recorded in the selection. A
// personal selection without them follows the active hosts.
export function remainingHosts(
  name: string,
  selection: SkillSelection | undefined,
  current: SkillHost[],
  requested: SkillHost[] | undefined,
): { remaining?: SkillHost[]; removed?: SkillHost[]; absent: SkillHost[] } {
  if (requested === undefined) return { absent: [] }

  if (!selection)
    throw new Error(
      `Skill "${name}" has no selection. Run the command without --host to remove its records.`,
    )

  const base =
    selection.fixedHosts || selection.hosts.length > 0
      ? selection.hosts
      : current

  const removed = requested.filter((host) => base.includes(host))
  const absent = requested.filter((host) => !base.includes(host))
  const remaining = base.filter((host) => !removed.includes(host))

  return {
    remaining: remaining.length === 0 ? undefined : remaining,
    removed,
    absent,
  }
}

// Sync refuses an edited Atlas copy, and removal refuses it with the same advice.
export function editedCopy(
  destination: string,
  user: boolean,
  pinned?: Parameters<typeof hasLocalEdits>[2],
): boolean {
  try {
    return hasLocalEdits(destination, user, pinned)
  } catch (error) {
    if (
      error instanceof UnsupportedSkillResource ||
      error instanceof SyntaxError
    )
      return false

    throw error
  }
}

// The skill state and the hosts removal plans with.
export function removalContext(
  scope: PathValue,
  ledger: SkillState,
  root: string,
  options: RemoveOptions,
) {
  const user = options.scope === 'user'
  const raw = ledger.read()
  const manifest = user ? personalManifest(scope).manifest : undefined

  const active = user
    ? (manifest?.hosts ??
      detectHosts(scope.written, process.env.PATH ?? '', root, options.home))
    : undefined

  const state = migrateSkillState(
    raw,
    user ? scope : undefined,
    manifest !== undefined,
  )

  return { raw, state, active, profile: manifest !== undefined }
}

// The folders that the hosts still selected for each skill read, for
// recovery before a removal.
export function removalReaders(
  root: string,
  scope: PathValue,
  ledger: SkillState,
  options: RemoveOptions,
): Readers {
  const { state, active, profile } = removalContext(
    scope,
    ledger,
    root,
    options,
  )

  return selectedReaders({
    root: scope,
    scope: options.scope,
    state,
    active,
    profile,
  })
}

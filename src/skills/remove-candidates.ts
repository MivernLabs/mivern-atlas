import { join, dirname } from 'node:path'
import { type PathValue } from '../files/index.ts'
import { coverSkillDirs } from '../hosts/index.ts'
import {
  type SkillScope,
  type SkillHost,
  type SkillSelection,
  type InstallPath,
} from './state/index.ts'
import { type SkillRoute, decodeRoute, skillRoute } from './routes.ts'
import { hasLocalEdits } from './ownership.ts'
import { UnsupportedSkillResource } from './resources.ts'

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

// The hosts that keep the selection, or undefined when the whole skill goes.
// Explicit personal hosts and project hosts are recorded in the selection. A
// personal selection without them follows the active hosts.
export function remainingHosts(
  name: string,
  selection: SkillSelection | undefined,
  current: SkillHost[],
  removed: SkillHost[] | undefined,
): SkillHost[] | undefined {
  if (removed === undefined) return undefined

  if (!selection)
    throw new Error(
      `Skill "${name}" has no selection. Run the command without --host to remove its records.`,
    )

  const base =
    selection.fixedHosts || selection.hosts.length > 0
      ? selection.hosts
      : current

  const unknown = removed.filter((host) => !base.includes(host))

  if (unknown.length > 0)
    throw new Error(
      `Skill "${name}" is not selected for ${unknown.join(', ')}. Its hosts are ${base.join(', ') || 'none'}.`,
    )

  const remaining = base.filter((host) => !removed.includes(host))

  return remaining.length === 0 ? undefined : remaining
}

// Sync refuses an edited Atlas copy, and removal refuses it with the same advice.
export function editedCopy(destination: string, user: boolean): boolean {
  try {
    return hasLocalEdits(destination, user)
  } catch (error) {
    if (
      error instanceof UnsupportedSkillResource ||
      error instanceof SyntaxError
    )
      return false

    throw error
  }
}

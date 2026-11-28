import { join } from 'node:path'
import { type PathValue, tryPhysicalPath } from '../files/index.ts'
import { hosts as registry, skillDirs } from '../hosts/index.ts'
import {
  type SkillHost,
  type SkillScope,
  type SkillSelection,
  type InstallPath,
  installRecords,
} from './state/index.ts'
import { syncHosts } from './sync-hosts.ts'

// The physical folders the given hosts read a skill from. Host folders can
// be links to one another, so copies compare by the place they occupy.
export function hostLocations(
  root: PathValue,
  scope: SkillScope,
  name: string,
  ids: readonly SkillHost[] | undefined,
): Set<string> {
  return new Set(
    registry
      .filter(({ id }) => ids?.includes(id))
      .flatMap((host) => skillDirs(host, scope))
      .map((dir) => {
        const path = join(root.written, dir, name)

        return tryPhysicalPath(path) ?? path
      }),
  )
}

// The physical folders read by the hosts each skill is still selected for:
// the hosts its selection names and those sync installs it for on this
// machine. Recovery keeps a copy in such a folder, as a fresh removal does.
export type Readers = (name: string) => ReadonlySet<string>

export function selectedReaders(options: {
  root: PathValue
  scope: SkillScope
  state: {
    selections: Record<string, SkillSelection>
    installs?: Record<string, InstallPath[]>
  }
  active: SkillHost[] | undefined
  profile: boolean
}): Readers {
  const { root, scope, state, active, profile } = options

  return (name) => {
    const selection = Object.hasOwn(state.selections, name)
      ? state.selections[name]!
      : undefined

    if (!selection) return new Set()

    const { hosts } = syncHosts({
      name,
      selection,
      installs: installRecords(state, name),
      active,
      profile,
    })

    return hostLocations(root, scope, name, [...selection.hosts, ...hosts])
  }
}

import { join } from 'node:path'
import { type PathValue, tryPhysicalPath } from '../files/index.ts'
import {
  hosts as registry,
  skillDirs,
  coverSkillDirs,
  type RegisteredHost,
} from '../hosts/index.ts'
import {
  type SkillHost,
  type SkillScope,
  type SkillSelection,
  type InstallPath,
  installRecords,
} from './state/index.ts'
import { type SkillRoute } from './routes.ts'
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
      .flatMap((host) => hostSkillRoutes(root, scope, name, host))
      .map(({ destination }) => destination),
  )
}

export function hostSkillRoutes(
  root: PathValue,
  scope: SkillScope,
  name: string,
  host: RegisteredHost,
): SkillRoute[] {
  return skillDirs(host, scope).map((dir) => {
    const requested = join(root.written, dir, name)
    const destination = tryPhysicalPath(requested) ?? requested

    return { requested, destination }
  })
}

// The physical folders sync installs a skill into for the given hosts. A
// host can read more folders than this. OpenCode reads .claude/skills and
// .agents/skills, for example, and sync moves its copy to .agents/skills
// once Claude goes.
export function targetLocations(
  root: PathValue,
  scope: SkillScope,
  name: string,
  ids: readonly SkillHost[],
): Set<string> {
  return new Set(
    coverSkillDirs(ids, scope).map((dir) => {
      const path = join(root.written, dir, name)

      return tryPhysicalPath(path) ?? path
    }),
  )
}

// The physical folders sync installs each skill into on this machine, for
// the hosts it is still selected for. Recovery keeps a copy Atlas has not
// moved yet in such a folder. Sync's retirement keeps the same copies, so a
// rerun finishes the retirement it started. A selection whose hosts are not
// active here keeps the folders of its saved hosts.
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

    return targetLocations(
      root,
      scope,
      name,
      hosts.length > 0 ? hosts : selection.hosts,
    )
  }
}

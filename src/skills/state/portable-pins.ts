import { dirname, join } from 'node:path'
import { type PathValue } from '../../files/index.ts'
import { coverSkillDirs } from '../../hosts/index.ts'
import { statOptionalSkillPath } from '../link-limits.ts'
import { type InstallPath, type SkillScope, type SkillPin } from './records.ts'
import { type StateWrite } from './store.ts'

export function skillRouteExists(path: string): boolean {
  return statOptionalSkillPath(path) !== undefined
}

export function portableSkillPins(
  root: PathValue,
  scope: SkillScope,
  { pins, selections, lockRoutes }: StateWrite,
  local: Record<string, InstallPath[]>,
  routeExists: (path: string) => boolean,
): Record<string, SkillPin> {
  return Object.fromEntries(
    Object.entries(pins).map(([name, { paths, ...pin }]) => {
      if (scope === 'user') {
        const routes =
          lockRoutes && Object.hasOwn(lockRoutes, name)
            ? lockRoutes[name]
            : undefined

        const kept = legacyRoutes(root, routes ?? [], local[name], routeExists)

        return [name, kept.length > 0 ? { ...pin, paths: kept } : pin]
      }

      if (paths === undefined) return [name, pin]

      const selection = Object.hasOwn(selections, name)
        ? selections[name]
        : undefined

      const dirs = selection ? coverSkillDirs(selection.hosts, 'project') : []

      return [
        name,
        {
          ...pin,
          paths: paths
            .filter(({ requested }) => dirs.includes(dirname(requested)))
            .map(({ requested, destination }) => ({ requested, destination })),
        },
      ]
    }),
  )
}

// A personal lock from before 0.2.0 lists the routes it installed. Keep
// each route while its copy exists and this machine has no install record.
function legacyRoutes(
  root: PathValue,
  routes: InstallPath[],
  records: InstallPath[] | undefined,
  routeExists: (path: string) => boolean,
): InstallPath[] {
  return routes
    .filter(
      ({ requested, destination }) =>
        !records?.some((record) => record.requested === requested) &&
        routeExists(join(root.resolved, destination)),
    )
    .map(({ requested, destination }) => ({ requested, destination }))
}

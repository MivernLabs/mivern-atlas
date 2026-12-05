import { join } from 'node:path'
import { stat, tryPhysicalPath } from '../files/index.ts'
import { type Scope, type RegisteredHost, skillDirs } from '../hosts/index.ts'
import { decodeRoute, scopeDirectory } from './routes.ts'
import { SkillState, migrateSkillState, matchingPin } from './state/index.ts'

export type InstalledSkill = {
  name: string
  path: string
  source: string
  revision: string | null
}

export function installedSkills(
  options: { directory: string; scope: Scope },
  hosts: readonly RegisteredHost[],
): Map<RegisteredHost['id'], InstalledSkill[]> {
  const { directory, scope } = options
  const root = scopeDirectory(directory, scope, directory)

  const state = migrateSkillState(
    new SkillState(root, scope).read(),
    scope === 'user' ? root : undefined,
    true,
  )

  const result = new Map(hosts.map(({ id }) => [id, [] as InstalledSkill[]]))

  for (const [name, selection] of Object.entries(state.selections)) {
    const pin = matchingPin(state, name, selection)

    if (!pin?.paths?.length) continue

    const destinations = new Set(
      pin.paths.map(
        (route) => decodeRoute(root, scope, name, route).destination,
      ),
    )

    for (const host of hosts) {
      const copies = result.get(host.id)!
      const seen = new Set<string>()

      for (const dir of skillDirs(host, scope)) {
        const folder = join(root.written, dir, name)

        if (!stat(folder)?.isDirectory()) continue

        const physical = tryPhysicalPath(folder)

        if (
          physical === undefined ||
          !destinations.has(physical) ||
          seen.has(physical)
        )
          continue

        const path = join(physical, 'SKILL.md')

        if (!stat(path)?.isFile()) continue

        seen.add(physical)

        copies.push({
          name,
          path: join(folder, 'SKILL.md'),
          source: pin.source,
          revision: pin.revision ?? null,
        })
      }
    }
  }

  return result
}

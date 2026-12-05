import { statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isUnresolvable, stat } from '../files/index.ts'
import { type Scope, type RegisteredHost } from '../hosts/index.ts'
import { hostSkillRoutes } from './readers.ts'
import { decodeRoute, scopeDirectory } from './routes.ts'
import { SkillState, migrateSkillState, matchingPin } from './state/index.ts'

export type InstalledSkill = {
  readonly name: string
  readonly path: string
  readonly source: string
  readonly revision: string | null
}

export function installedSkills(
  options: { directory: string; scope: Scope },
  hosts: readonly RegisteredHost[],
): Map<
  RegisteredHost['id'],
  {
    skills: InstalledSkill[]
    unreadable: Set<string>
  }
> {
  const { directory, scope } = options
  const root = scopeDirectory(directory, scope, directory)

  const state = migrateSkillState(
    new SkillState(root, scope).read(),
    scope === 'user' ? root : undefined,
    true,
  )

  const result = new Map(
    hosts.map(({ id }) => [
      id,
      { skills: [] as InstalledSkill[], unreadable: new Set<string>() },
    ]),
  )

  for (const [name, selection] of Object.entries(state.selections)) {
    const pin = matchingPin(state, name, selection)

    if (!pin?.paths?.length) continue

    const destinations = new Set(
      pin.paths.map(
        (route) => decodeRoute(root, scope, name, route).destination,
      ),
    )

    for (const host of hosts) {
      const copies = result.get(host.id)

      if (!copies) continue

      const seen = new Set<string>()

      for (const { requested, destination } of hostSkillRoutes(
        root,
        scope,
        name,
        host,
      )) {
        try {
          if (!stat(requested)?.isDirectory()) {
            if (blockedByFile(requested, root.written)) {
              copies.unreadable.add(requested)
            }

            continue
          }

          if (!destinations.has(destination) || seen.has(destination)) continue
          if (!stat(join(destination, 'SKILL.md'))?.isFile()) continue
        } catch (error) {
          if (!isUnresolvable(error)) throw error

          copies.unreadable.add(requested)

          continue
        }

        seen.add(destination)

        copies.skills.push({
          name,
          path: join(requested, 'SKILL.md'),
          source: pin.source,
          revision: pin.revision ?? null,
        })
      }
    }
  }

  return result
}

function blockedByFile(requested: string, root: string): boolean {
  let path = requested

  while (path !== root) {
    const entry = statSync(path, { throwIfNoEntry: false })

    if (entry) return !entry.isDirectory()

    path = dirname(path)
  }

  return false
}

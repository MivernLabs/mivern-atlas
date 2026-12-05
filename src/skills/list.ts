import {
  type SkillScope,
  type SkillHost,
  SkillState,
  matchingPin,
  migrateSkillState,
} from './state/index.ts'
import { scopeDirectory } from './routes.ts'
import { personalManifest } from './sources.ts'

type ListedSkill = {
  name: string
  source: string
  revision: string | null
  hosts: SkillHost[] | null
}

export function listSkills(
  root: string,
  scopeType: SkillScope,
  home?: string,
): ListedSkill[] {
  const scope = scopeDirectory(root, scopeType, home)
  const user = scopeType === 'user'
  const manifest = user ? personalManifest(scope).manifest : undefined

  const state = migrateSkillState(
    new SkillState(scope, scopeType).read(),
    user ? scope : undefined,
    manifest !== undefined,
  )

  return Object.entries(state.selections)
    .sort(([a], [b]) => {
      if (a === b) return 0

      return a < b ? -1 : 1
    })
    .map(([name, selection]) => {
      const pin = matchingPin(state, name, selection)

      return {
        name,
        source: pin?.source ?? selection.request,
        revision: pin?.revision ?? null,
        hosts:
          user && selection.hosts.length === 0
            ? (manifest?.hosts ?? null)
            : selection.hosts,
      }
    })
}

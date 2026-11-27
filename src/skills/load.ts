import { type SkillScope, type SkillHost } from './state/index.ts'
import { basename } from 'node:path'

export type Options = {
  scope: SkillScope
  hosts?: SkillHost[] | 'all'
  dryRun?: boolean
  name?: string
  ref?: string
  path?: string
  home?: string
}

export function selectResource<T extends { path: string }>(
  resources: readonly T[],
  name?: string,
): T {
  const matches =
    name === undefined
      ? resources
      : resources.filter((resource) => basename(resource.path) === name)
  const match = matches[0]
  if (!match)
    throw new Error(
      name
        ? `This pack has no skill named "${name}".`
        : 'This pack has no skills at the selected version.',
    )
  if (matches.length !== 1)
    throw new Error(
      `Select one skill with --name. Available: ${resources.map((item) => basename(item.path)).join(', ')}.`,
    )
  return match
}

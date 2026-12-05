import { basename } from 'node:path'
import { portablePath } from '../files/index.ts'
import { scopedCommand } from '../output/index.ts'
import { skillName } from './metadata.ts'
import { type Skill } from './state/index.ts'

export function skillFolderConflicts(
  resources: readonly { path: string }[],
): Error[] {
  const folders = new Map<string, string[]>()

  for (const { path } of resources) {
    const name = basename(path)
    const paths = folders.get(name)

    if (paths) paths.push(path)
    else folders.set(name, [path])
  }

  return [...folders.values()]
    .filter((paths) => paths.length > 1)
    .map(
      (paths) =>
        new Error(
          `Skill folders ${paths.map((path) => JSON.stringify(path)).join(', ')} share a folder name. Give each folder a different name and update the descriptor paths.`,
        ),
    )
}

export class SkillResourceMissing extends Error {}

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
    throw new SkillResourceMissing(
      name
        ? `This pack has no skill named "${name}".`
        : 'This pack has no skills at the selected version.',
    )

  if (matches.length !== 1) {
    const [conflict] = skillFolderConflicts(matches)

    if (conflict) throw conflict

    throw new Error(
      `Select one skill with --name. Available: ${resources.map((item) => basename(item.path)).join(', ')}.`,
    )
  }

  return match
}

export type PackSkillUpdate = {
  name: string
  folder: string | undefined
  pack: string
  origin?: string | undefined
  flags: string | undefined
}

export async function choosePackSkill<T extends { path: string }>(options: {
  resources: readonly T[]
  explicit: string | undefined
  version: string
  update: PackSkillUpdate | undefined
  load: (resource: T) => Skill | Promise<Skill>
}): Promise<Skill & { resourceName?: string }> {
  const { resources, explicit, version, update, load } = options

  if (!update) return load(selectResource(resources, explicit))

  const { name, folder, pack, flags, origin } = update
  const folders = resources.filter(({ path }) => basename(path) === folder)
  const preferred = folders.length === 1 ? folders[0] : undefined

  if (preferred) {
    const skill = await load(preferred)

    if (skillName(skill.files) === name)
      return withChosenResource(preferred, skill)
  }

  let match: { resource: T; skill: Skill } | undefined

  for (const resource of resources) {
    if (resource === preferred) continue

    const skill = await load(resource)

    if (skillName(skill.files) !== name) continue

    if (match) throw selectionRefusal('Several resources declare')

    match = { resource, skill }
  }

  if (!match) throw selectionRefusal('No resource declares')

  return withChosenResource(match.resource, match.skill)

  function withChosenResource(
    resource: T,
    skill: Skill,
  ): Skill & { resourceName?: string } {
    if (resources.length === 1 && explicit === undefined) return skill

    const resourceName = basename(resource.path)
    selectResource(resources, resourceName)

    return { ...skill, resourceName }
  }

  function selectionRefusal(problem: string): Error {
    const remove = scopedCommand(`atlas skill remove ${name}`, flags)
    const available = resources.map(({ path }) => basename(path))
    const request = `${pack}@${available.length > 0 ? version : '<version>'}`

    const add = scopedCommand(
      `atlas skill add ${request} --name <folder>`,
      flags,
    )

    const choice =
      available.length > 0
        ? `Choose one of these folders: ${available.join(', ')}.`
        : 'Choose a published version and folder that provide the skill.'

    return new Error(
      `${problem} skill "${name}" in the latest version. ${choice} Run ${remove}, then ${add}${origin === undefined ? '' : ` from ${portablePath(origin)}`}.`,
    )
  }
}

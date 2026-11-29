import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type PathValue } from '../files/index.ts'
import { parseDescriptor } from '../catalog/index.ts'
import { packRequest } from '../manifest/index.ts'
import { localPackFolder, selectResource } from './load.ts'
import { isLocalRequest } from './sources.ts'
import {
  type InstallPath,
  type Skill,
  type SkillSelection,
} from './state/index.ts'

// The source folder that a pack skill had at each earlier version this
// machine's install records name, when the folder moved between versions.
// A pack in a local catalog keeps its earlier descriptors, so the descriptor
// of a recorded version names the folder Atlas installed from. The source
// keeps the spelling of the loaded skill's catalog, so it compares with a
// copy's marker as the loaded source does. A version whose descriptor
// cannot be read, and every GitHub catalog, has no entry, and Atlas then
// treats the copy as one from a different source.
export function movedPackSources(options: {
  root: string
  selection: Pick<SkillSelection, 'request' | 'name'>
  skill: Pick<Skill, 'source' | 'revision'>
  records: readonly InstallPath[] | undefined
  home?: PathValue
}): ReadonlyMap<string, string> {
  const { root, selection, skill, records = [], home } = options
  const moved = new Map<string, string>()
  const { request } = selection

  if (
    !skill.source.startsWith('catalog:') ||
    isLocalRequest(request) ||
    request.startsWith('https://')
  )
    return moved

  const { name } = packRequest(request)
  const packName = name.split('/')[1]
  const separator = skill.source.lastIndexOf(':')
  const catalog = skill.source.slice(0, separator + 1)

  if (!packName || !skill.source.startsWith(`${catalog}${packName}/`))
    return moved

  const revisions = new Set(
    records.flatMap(({ revision }) =>
      revision === undefined || revision === skill.revision ? [] : [revision],
    ),
  )

  for (const revision of revisions) {
    const path = earlierSkillPath(root, `${name}@${revision}`, selection, home)

    const source =
      path === undefined ? undefined : `${catalog}${packName}/${path}`

    if (source !== undefined && source !== skill.source)
      moved.set(revision, source)
  }

  return moved
}

// The skill folder the pack's descriptor for that version names, selected as
// the request selects it.
function earlierSkillPath(
  root: string,
  request: string,
  selection: Pick<SkillSelection, 'name'>,
  home?: PathValue,
): string | undefined {
  try {
    const { name, version } = packRequest(request)
    const folder = localPackFolder(root, request, home)

    if (folder === undefined || version === undefined) return undefined

    const packName = name.split('/')[1]!
    const file = `${packName}/${version}.json`

    const descriptor = parseDescriptor(
      readFileSync(join(folder, `${version}.json`), 'utf8'),
      file,
    )

    if (descriptor.name !== packName || descriptor.version !== version)
      return undefined

    return selectResource(
      descriptor.resources.filter((resource) => resource.kind === 'skill'),
      selection.name,
    ).path
  } catch {
    return undefined
  }
}

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { decodeStateText, type PathValue } from '../files/index.ts'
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
// copy's marker as the loaded source does. Missing or unreadable descriptors
// and GitHub catalogs have no entry. A local descriptor with invalid UTF-8
// stops the command and names the file to fix.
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
  let packName: string
  let version: string
  let path: string
  let bytes: Buffer

  try {
    const requested = packRequest(request)
    const folder = localPackFolder(root, request, home)

    if (folder === undefined || requested.version === undefined)
      return undefined

    packName = requested.name.split('/')[1]!
    version = requested.version
    path = join(folder, `${version}.json`)
    bytes = readFileSync(path)
  } catch {
    return undefined
  }

  const text = decodeStateText(bytes, path)

  try {
    const descriptor = parseDescriptor(text, path)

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

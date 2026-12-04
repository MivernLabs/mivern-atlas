import { readlinkSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import {
  fileIdentity,
  inside,
  isAccessDenied,
  physicalPath,
  portablePath,
  stat,
  tryPhysicalPath,
} from '../../files/index.ts'
import { brokenLink, linkTarget } from '../link-forms.ts'
import { maxLinks } from '../link-walk.ts'
import { type SkillRoute } from '../routes.ts'
import { linkLead } from './link-target.ts'
import { type Walk } from './route-walk.ts'
import { folderRenameSteps } from './folder-rename-steps.ts'

export function hostTargetAdvice({
  route,
  copy,
  run,
  why,
  unnamed,
  ambiguous,
  link,
  file,
}: {
  route: SkillRoute
  copy: string
  run: string
  why: string
  unnamed: string
  ambiguous?: boolean
  link?: string
  file?: string
}): string | undefined {
  const { requested, destination } = route

  if (basename(requested) !== basename(destination)) return undefined

  const recorded = dirname(destination)

  const change =
    link === undefined
      ? plainFolderChange(dirname(requested), recorded)
      : hostLinkChange(link, recorded)

  if (change === undefined) {
    return link !== undefined && linkLead(link, recorded) === 'elsewhere'
      ? unnamed
      : undefined
  }

  if (change.kind === 'spelling') {
    const steps = folderRenameSteps(change.current, recorded)

    return `${copy} reaches a folder whose path spelling changed. ${steps} ${run}`
  }

  if (change.kind === 'blocked') {
    if (ambiguous) return unnamed

    return linkedBlockMessage(
      copy,
      blockedTargetStep(recorded, file, change.code),
      run,
    )
  }

  if (link === undefined) return undefined

  const lead = linkLead(link, recorded)

  if (lead === 'unproven') return undefined
  if (ambiguous || (lead === 'elsewhere' && !change.limited)) return unnamed

  const target = portablePath(recorded)

  return `${copy} leads through the link ${portablePath(link)}. That link no longer leads to ${target}. ${why} Make the link lead to ${target} again. ${run}`
}

export function plainFileBlock({
  destination,
  file,
  writtenFile,
  copy,
  run,
}: {
  destination: string
  file?: string
  writtenFile?: string
  copy: string
  run: string
}): string | undefined {
  if (
    file === undefined ||
    file === destination ||
    writtenFile === undefined ||
    physicalPath(writtenFile) !== file
  )
    return undefined

  const step = blockedTargetStep(dirname(destination), file)

  return `${copy} is blocked. ${step} ${run}`
}

// The recorded install reached the host folder through this parent.
export function requestedParentFileStep(
  { file, stop }: Walk,
  host: string,
): string | undefined {
  if (file === undefined || !inside(file, host) || file === host)
    return undefined
  if (stop !== undefined && stop.code !== 'ENOTDIR') return undefined

  return `A file replaced the folder ${portablePath(file)} along the requested host path ${portablePath(host)}. Put that folder back.`
}

// When staging cannot be reached, only give file advice if the host link
// still names the blocked target the removal recorded.
export function linkedFileBlock({
  link,
  recorded,
  file,
  copy,
  run,
}: {
  link: string
  recorded: string
  file: string
  copy: string
  run: string
}): string | undefined {
  if (hostLinkChange(link, recorded)?.kind !== 'blocked') return undefined

  return linkedBlockMessage(copy, blockedTargetStep(recorded, file), run)
}

function linkedBlockMessage(copy: string, step: string, run: string): string {
  return `${copy} uses a link that still names its recorded target. ${step} ${run}`
}

function blockedTargetStep(
  recorded: string,
  file: string | undefined,
  code?: string,
) {
  const target = portablePath(recorded)

  if (file === recorded)
    return `A file replaced the recorded target folder ${target}. Put that folder back.`

  if (file !== undefined)
    return `A file replaced the folder ${portablePath(file)} along the recorded target path ${target}. Put that folder back.`

  if (code === 'ENOTDIR')
    return `A folder along the recorded target path ${target} changed. Put that folder back.`

  return `The recorded target folder ${target} is missing. Put it back.`
}

type SpellingChange = { kind: 'spelling'; current: string }

function plainFolderChange(
  requested: string,
  recorded: string,
): SpellingChange | undefined {
  const current = physicalPath(requested)

  if (
    current === recorded ||
    current.normalize('NFC').toLowerCase() !==
      recorded.normalize('NFC').toLowerCase() ||
    tryPhysicalPath(recorded) !== current ||
    !stat(current)?.isDirectory()
  )
    return undefined

  const identity = fileIdentity(current)

  if (identity === undefined || fileIdentity(recorded) !== identity)
    return undefined

  return { kind: 'spelling', current }
}

function hostLinkChange(
  link: string,
  recorded: string,
):
  | SpellingChange
  | { kind: 'blocked'; code?: 'ENOENT' | 'ENOTDIR' }
  | { kind: 'elsewhere'; limited?: boolean }
  | undefined {
  let current: string

  try {
    current = physicalPath(link)
  } catch (error) {
    if (isAccessDenied(error)) return undefined

    const code = (error as NodeJS.ErrnoException).code

    if (code === 'ELOOP') return { kind: 'elsewhere', limited: true }

    if (code === 'ENOENT' || code === 'ENOTDIR') {
      const target = brokenTarget(link, recorded)

      if (target === 'recorded') return { kind: 'blocked', code }
      if (target === 'limit') return { kind: 'elsewhere', limited: true }
    }

    return { kind: 'elsewhere' }
  }

  if (current === recorded) {
    const entry = stat(current)

    return entry && !entry.isDirectory() ? { kind: 'blocked' } : undefined
  }

  return tryPhysicalPath(recorded) === current && stat(current)?.isDirectory()
    ? { kind: 'spelling', current }
    : { kind: 'elsewhere' }
}

// Follow the broken links in the target's text. The recorded physical path
// has already been checked for new links, so reaching it proves which
// folder the chain names even when the folder cannot be opened.
function brokenTarget(
  link: string,
  recorded: string,
): 'recorded' | 'limit' | undefined {
  const followed = new Set<string>()
  let path = link

  try {
    while (followed.size < maxLinks) {
      const next = brokenLink(path)

      if (next === undefined) return undefined
      if (followed.has(next)) return 'limit'

      followed.add(next)

      const target = linkTarget(physicalPath(dirname(next)), readlinkSync(next))

      if (target === undefined) return undefined

      path = join(target, relative(next, path))

      if (path === recorded) return 'recorded'
    }
  } catch {
    return undefined
  }

  return 'limit'
}

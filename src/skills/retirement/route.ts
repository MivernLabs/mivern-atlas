import { dirname } from 'node:path'
import { UnsafeDestination, type PathValue } from '../../files/index.ts'
import { type SkillScope } from '../state/index.ts'
import {
  type SkillRoute,
  SkillHostNotDirectory,
  requestedBases,
  skillRoute,
} from '../routes.ts'
import { tryPhysicalAlias, unresolvedMessage } from '../path-forms.ts'
import { errorCode, isBrokenPathCode } from '../link-walk.ts'
import { statRetiringSkillPath } from '../link-limits.ts'
import { sameDiskFolder, tryIdentity } from './folder-match.ts'

export type ChangedRetirementRoute = {
  // Undefined means the route has no identity. Null means neither path matches it.
  copyPath: string | null | undefined
  linkPath?: string
}

export function obsoleteRouteAvailable(
  root: PathValue,
  scope: SkillScope,
  route: SkillRoute,
) {
  try {
    return (
      skillRoute(root, scope, route.requested).destination === route.destination
    )
  } catch (error) {
    const code = errorCode(error)

    if (
      error instanceof UnsafeDestination ||
      error instanceof SkillHostNotDirectory ||
      code === 'ENOTDIR'
    )
      return false

    if (code !== undefined && !isBrokenPathCode(code)) {
      throw new UnsafeDestination(unresolvedMessage(route.requested, code), {
        cause: error,
      })
    }

    throw error
  }
}

export function statRetiringCopy(
  root: PathValue,
  scope: SkillScope,
  route: SkillRoute,
): ReturnType<typeof statRetiringSkillPath> {
  try {
    return statRetiringSkillPath(route.destination)
  } catch (error) {
    if (
      !(error instanceof UnsafeDestination) ||
      errorCode(error.cause) !== 'ENOTDIR'
    )
      throw error

    const parent = dirname(route.destination)
    const requestedHost = dirname(route.requested)

    const formerHosts = requestedBases(
      { written: root.resolved, resolved: root.resolved },
      scope,
    )

    // An old host folder can itself be a file. An unrelated recorded
    // destination still needs the normal unresolved path check.
    if (
      sameDiskFolder(parent, requestedHost) ||
      formerHosts.some((base) => sameDiskFolder(parent, base))
    )
      return undefined

    throw error
  }
}

// Use the two recorded spellings to locate the copy for the warning.
export function recordedCopyPath(
  route: SkillRoute & { identity?: string },
): string | null | undefined {
  if (route.identity === undefined) return

  for (const path of [route.destination, route.requested]) {
    const physical = tryPhysicalAlias(path)

    if (physical !== undefined && tryIdentity(physical) === route.identity)
      return physical
  }

  return null
}

import { join, relative, sep } from 'node:path'
import { portablePath, type PathValue, stat } from '../../files/index.ts'
import { type SkillScope } from '../state/index.ts'
import { type SkillRoute, checkSkillRoute } from '../routes.ts'

// Checks the route of an install journal that recovery moves files through.
// A link that the user put in place of the host folder or the copy after the
// interruption stays at every rerun, so a rerun alone never helps. The
// message names the link and the step that lets recovery run. Recovery never
// moves files through such a link.
export function checkRecoveryRoute(
  root: PathValue,
  scope: SkillScope,
  route: SkillRoute,
): void {
  try {
    checkSkillRoute(root, scope, route)
  } catch (error) {
    const link = routeLink(root, route.requested)

    if (link === undefined) throw error

    throw new Error(
      `Skill destination "${portablePath(route.requested)}" of an interrupted install leads through the link ${portablePath(link)}. Recovery moves files only through the path the install recorded, so every rerun stops here while the link stays. Replace the link with the original folder, then run atlas sync.`,
      { cause: error },
    )
  }
}

// The first link along requested below the scope folder, or undefined when
// there is none or Atlas cannot read the path.
function routeLink(root: PathValue, requested: string): string | undefined {
  let current = root.written

  try {
    for (const part of relative(root.written, requested).split(sep)) {
      current = join(current, part)

      if (stat(current)?.isSymbolicLink()) return current
    }
  } catch {
    return undefined
  }

  return undefined
}

import { join } from 'node:path'
import {
  portablePath,
  tryPhysicalPath,
  type PathValue,
} from '../../files/index.ts'
import { hosts, skillDirs, coverSkillDirs } from '../../hosts/index.ts'
import { type SkillHost, type SkillScope } from '../state/index.ts'
import { hostLocations } from '../readers.ts'

// A remaining host may still read the old copy until sync installs its new one.
export function remainingReaderReason(options: {
  scope: PathValue
  scopeType: SkillScope
  name: string
  remaining: SkillHost[] | undefined
  dir: string
  place: string
}): string {
  const { scope, scopeType, name, remaining, dir, place } = options
  const covering = coverSkillDirs(remaining ?? [], scopeType)

  if (covering.includes(dir)) return 'other selected hosts read it'

  const readers = hosts.filter(
    ({ id }) =>
      remaining?.includes(id) &&
      hostLocations(scope, scopeType, name, [id]).has(place),
  )

  const target = covering.find((dir) =>
    readers.some((host) => skillDirs(host, scopeType).includes(dir)),
  )

  const moved = target && join(scope.written, target, name)

  // Through a link, the covering folder can be this same folder.
  if (!moved || (tryPhysicalPath(moved) ?? moved) === place) {
    return 'other selected hosts read it'
  }

  return `${readers.map((host) => host.name).join(' and ')} ${readers.length > 1 ? 'read' : 'reads'} it until atlas sync moves the copy to ${portablePath(moved)}`
}

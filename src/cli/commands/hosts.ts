import { type Invocation } from '../arguments.ts'
import { ignoredHostHomes, listHosts, userHome } from '../../hosts/index.ts'
import { type ProjectContext, pinnedHosts } from '../../project/index.ts'

export function runHosts(
  { values, scope }: Invocation,
  project: ProjectContext,
): void {
  const hosts = listHosts(scope, {
    override: values.home,
    pinned: pinnedHosts(project),
  })

  // The same warning sync and doctor print, on stderr so --json stays valid.
  // Listing hosts never fails because of it.
  if (scope === 'user') {
    let warnings: string[] = []

    try {
      warnings = ignoredHostHomes(
        userHome(values.home),
        values.home,
        hosts.filter(({ selected }) => selected).map(({ id }) => id),
      )
    } catch {
      // The listing above already resolved what it could.
    }

    for (const warning of warnings) console.error(warning)
  }

  if (values.json) console.log(JSON.stringify(hosts, null, 2))
  else
    for (const host of hosts) {
      console.log(
        `${host.id} (${host.name}, ${hostStatus(scope, host)})\n  Instructions: ${host.instructionFile ?? 'Unavailable'}\n  Skills: ${host.skillDirectory ?? 'No destination selected'}\n  ${host.notes}\n  ${host.docs.join(' ')}`,
      )
    }
}

function hostStatus(
  scope: Invocation['scope'],
  { detected, selected }: { detected: boolean; selected: boolean },
) {
  const detection = detected ? 'detected' : 'not detected'

  if (scope === 'project' || detected === selected) return detection

  return `${detection}, ${selected ? 'selected by the profile' : 'not selected by the profile'}`
}

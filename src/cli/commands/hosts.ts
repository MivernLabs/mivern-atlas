import { writeStdoutLine } from '../../terminal/index.ts'
import { toned } from '../../output/index.ts'
import { writeStatusLines } from '../status.ts'
import { type Invocation } from '../arguments.ts'
import { ignoredHostHomes, listHosts, userHome } from '../../hosts/index.ts'
import { type ProjectContext, pinnedHosts } from '../../project/index.ts'
import { errorMessage } from '../../errors/index.ts'

export function runHosts(
  { values, scope }: Invocation,
  project: ProjectContext,
): void {
  // An invalid profile must not hide the host IDs its error asks the user to
  // look up, so the listing falls back to detection and warns.
  let pinned: ReturnType<typeof pinnedHosts>

  try {
    pinned = pinnedHosts(project)
  } catch (error) {
    writeStatusLines([
      toned(
        'warning',
        `${errorMessage(error)} Listing detected hosts instead of the profile's hosts.`,
      ),
    ])
  }

  const hosts = listHosts(scope, { override: values.home, pinned })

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

    writeStatusLines(warnings.map((warning) => toned('warning', warning)))
  }

  if (values.json) writeStdoutLine(JSON.stringify(hosts, null, 2))
  else
    for (const host of hosts) {
      writeStdoutLine(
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

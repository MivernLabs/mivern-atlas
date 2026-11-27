import { type Invocation } from '../arguments.ts'
import { ignoredHostHomes, listHosts, userHome } from '../../hosts/index.ts'

export function runHosts({ values, scope }: Invocation): void {
  const hosts = listHosts(scope, values.home)

  // The same warning sync and doctor print, on stderr so --json stays valid.
  // Listing hosts never fails because of it.
  if (scope === 'user') {
    let warnings: string[] = []

    try {
      warnings = ignoredHostHomes(
        userHome(values.home),
        values.home,
        hosts.filter(({ detected }) => detected).map(({ id }) => id),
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
        `${host.id} (${host.name}, ${host.detected ? 'detected' : 'not detected'})\n  Instructions: ${host.instructionFile ?? 'Unavailable'}\n  Skills: ${host.skillDirectory ?? 'No destination selected'}\n  ${host.notes}\n  ${host.docs.join(' ')}`,
      )
    }
}

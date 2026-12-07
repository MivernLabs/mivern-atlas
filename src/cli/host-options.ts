import { suggest } from '../errors/index.ts'
import { allHosts, isHostId, type HostId } from '../hosts/index.ts'
import { mark } from '../output/index.ts'
import { type Command } from './command-table.ts'
import { usageError } from './usage.ts'

export function parseHosts(
  requested: readonly string[] | undefined,
  command: Command,
): { hosts: 'all' | HostId[] | undefined; named: HostId[] } | undefined {
  const invalid = requested?.find((id) => id !== 'all' && !isHostId(id))

  if (invalid !== undefined) {
    return usageError(`Unknown host "${invalid}".`, command, {
      suggestions: suggest(invalid, [...allHosts, 'all']),
      next: [
        ['Run ', mark('command', 'atlas hosts'), ' for supported host IDs.'],
      ],
    })
  }

  const named = requested?.filter(isHostId)

  return {
    hosts: requested?.includes('all') ? 'all' : named,
    named: named ?? [],
  }
}

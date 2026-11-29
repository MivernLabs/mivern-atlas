import { basename } from 'node:path'
import { type PathValue, tryPhysicalPath } from '../../files/index.ts'
import { type SkillScope, type migrateSkillState } from '../state/index.ts'
import { decodeRoute } from '../routes.ts'
import {
  readTransaction,
  transactionPaths,
  transactionRecords,
} from '../transactions.ts'

// The paths that a guidance write must not reach while no skill syncs: the
// route of each copy the lock or this machine's install records name, and
// the copy and staging folder of each pending install or removal journal.
// Each path counts as spelled and as the physical path it leads to now, so
// a host folder that moved and was linked back is covered too. A journal or
// route that Atlas cannot read throws, so guidance waits until Atlas can
// name every path it protects.
export function protectedSkillPaths(
  root: PathValue,
  scope: SkillScope,
  state: ReturnType<typeof migrateSkillState>,
): string[] {
  const paths: string[] = []
  const installs = state.installs ?? {}
  const names = new Set([...Object.keys(state.pins), ...Object.keys(installs)])

  const keep = (path: string) => {
    paths.push(path)

    const physical = tryPhysicalPath(path)

    if (physical !== undefined && physical !== path) paths.push(physical)
  }

  for (const name of names) {
    const pin = Object.hasOwn(state.pins, name) ? state.pins[name] : undefined
    const recorded = Object.hasOwn(installs, name) ? installs[name]! : []

    for (const path of [...(pin?.paths ?? []), ...recorded])
      keep(decodeRoute(root, scope, name, path).destination)
  }

  for (const { record, kind } of transactionRecords(root)) {
    const transaction = readTransaction(record)
    const route = decodeRoute(root, scope, transaction.name, transaction.route)
    const id = basename(record, '.json')

    keep(route.destination)
    keep(transactionPaths(root, scope, route, id, kind).staging)
  }

  return paths
}

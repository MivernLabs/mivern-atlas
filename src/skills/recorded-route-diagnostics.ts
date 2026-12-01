import { basename, dirname, join } from 'node:path'
import { type Diagnostic } from '../project/index.ts'
import {
  type PathValue,
  fileIdentity,
  tryPhysicalPath,
} from '../files/index.ts'
import { errorMessage } from '../errors/index.ts'
import {
  type InstallPath,
  type SkillPin,
  type SkillScope,
} from './state/index.ts'
import { type SkillRoute, decodeRoute } from './routes.ts'
import { recordedRouteForms, recordedSkillEntries } from './protected-paths.ts'

// Runs the same route decoding and resolution that sync's guidance check runs
// on every recorded route, independent of which host folders the leftover scan
// can list. Skips routes that a journal or selection check already reported.
export function recordedRouteDiagnostics(options: {
  root: PathValue
  scope: SkillScope
  state: {
    pins: Record<string, SkillPin>
    installs?: Record<string, InstallPath[]>
    lockRoutes?: Record<string, InstallPath[]>
  }
  stoppedRoutes: readonly SkillRoute[]
  reportedCopies: ReadonlySet<string>
  label: (file: string) => string
}): {
  diagnostics: Diagnostic[]
  failedCopies: Set<string>
  failedIdentities: Set<string>
} {
  const { root, scope, state, stoppedRoutes, reportedCopies, label } = options

  const diagnostics: Diagnostic[] = []
  const failedCopies = new Set<string>()
  const failedIdentities = new Set<string>()
  const seenRecords = new Set<string>()
  const seenRoutes = new Set<string>()

  const isReported = (route: SkillRoute) => {
    const physicalDestination =
      tryPhysicalPath(route.destination) ?? route.destination

    return (
      reportedCopies.has(route.destination) ||
      reportedCopies.has(route.requested) ||
      reportedCopies.has(physicalDestination) ||
      failedCopies.has(route.destination) ||
      stoppedRoutes.some(
        ({ requested, destination }) =>
          requested === route.requested && destination === route.destination,
      )
    )
  }

  for (const { name, record } of recordedSkillEntries(state)) {
    const recordKey = `${name}\0${record.requested}\0${record.destination}`

    if (seenRecords.has(recordKey)) continue

    seenRecords.add(recordKey)

    let route: SkillRoute

    try {
      route = decodeRoute(root, scope, name, record)
    } catch (error) {
      diagnostics.push({
        ok: false,
        level: 'fail',
        file: label(join(root.written, record.requested)),
        message: errorMessage(error),
      })

      continue
    }

    const routeKey = `${route.requested}\0${route.destination}`

    if (seenRoutes.has(routeKey) || isReported(route)) continue

    seenRoutes.add(routeKey)

    try {
      recordedRouteForms(route)
    } catch (error) {
      diagnostics.push({
        ok: false,
        level: 'fail',
        file: label(route.requested),
        message: errorMessage(error),
      })

      for (const path of [route.requested, route.destination]) {
        failedCopies.add(path)
        const parent = dirname(path)

        failedCopies.add(
          join(tryPhysicalPath(parent) ?? parent, basename(path)),
        )

        const identity = tryIdentity(path)

        if (identity !== undefined) failedIdentities.add(identity)
      }
    }
  }

  return { diagnostics, failedCopies, failedIdentities }
}

function tryIdentity(path: string): string | undefined {
  try {
    return fileIdentity(path)
  } catch {
    return undefined
  }
}

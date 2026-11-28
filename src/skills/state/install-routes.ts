import { isAbsolute } from 'node:path'
import {
  anchorRoute,
  tryPhysicalPath,
  type PathValue,
} from '../../files/index.ts'
import {
  installPath,
  statePath,
  type InstallPath,
  type State,
} from './records.ts'

export function mergeInstallRoutes(
  root: PathValue,
  user: boolean,
  pins: State['pins'],
  routes: Record<string, InstallPath[]>,
): Pick<State, 'lockRoutes' | 'legacyRoutes' | 'foreignRoutes'> {
  const lockRoutes: Record<string, InstallPath[]> = {}
  let legacyRoutes = false
  let foreignRoutes = 0

  for (const [name, pin] of Object.entries(pins)) {
    const portable = pin.paths?.flatMap(
      ({ requested, destination, ...receipt }) => {
        if (user || Object.keys(receipt).length > 0) legacyRoutes = true

        const route = {
          requested: localRoute(root, requested),
          destination: localRoute(root, destination, true),
        }

        if (installPath(route)) return [route]

        foreignRoutes++

        return []
      },
    )

    if (portable) lockRoutes[name] = portable

    const local = Object.hasOwn(routes, name) ? routes[name]! : undefined

    if (!local) {
      pin.paths = portable
      continue
    }

    pin.paths = [
      ...local,
      ...(portable ?? []).filter(
        (route) =>
          !local.some(
            ({ requested, destination }) =>
              route.requested === requested &&
              route.destination === destination,
          ),
      ),
    ]
  }

  return { lockRoutes, legacyRoutes, foreignRoutes }
}

// Legacy records hold absolute paths, possibly spelled through another form of
// the home. A host route keeps its recorded spelling below the home so it still
// names a host folder. A destination names the place Atlas wrote, so it is resolved.
function localRoute(root: PathValue, path: string, destination = false) {
  if (!isAbsolute(path)) return path

  const route = anchorRoute(
    root,
    destination ? (tryPhysicalPath(path) ?? path) : path,
  )

  return statePath(route) ? route : undefined
}

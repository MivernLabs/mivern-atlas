import { basename, dirname, isAbsolute, join } from 'node:path'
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
          destination:
            localRoute(root, destination, true) ??
            movedDestination(root, requested),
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

// A legacy destination can resolve outside the home once the user moves the
// copy and points the host folder elsewhere, while the host route still leads
// to the copy. The route then records the copy path as sync would plan it now,
// in the host folder's resolved form, when that path lies inside the home. So
// the guidance check and sync still see the copy, and Atlas never writes or
// deletes through the old destination.
function movedDestination(root: PathValue, requested: string) {
  if (!isAbsolute(requested)) return undefined

  const folder = dirname(requested)

  return localRoute(
    root,
    join(tryPhysicalPath(folder) ?? folder, basename(requested)),
  )
}

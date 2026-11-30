import { basename, dirname, isAbsolute, join } from 'node:path'
import {
  anchorRoute,
  stat,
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
    const local = Object.hasOwn(routes, name) ? routes[name]! : undefined
    const held = new Set(local?.map(({ destination }) => destination))
    const moved: InstallPath[] = []

    const portable = pin.paths?.flatMap(
      ({ requested, destination, ...receipt }) => {
        if (user || Object.keys(receipt).length > 0) legacyRoutes = true

        const route = {
          requested: localRoute(root, requested),
          destination: localRoute(root, destination, true),
        }

        if (installPath(route)) {
          held.add(route.destination)

          return [route]
        }

        // The recorded destination outside the home stays skipped, even when
        // the host route still reaches a copy inside it.
        foreignRoutes++

        const copy = {
          ...route,
          destination: movedDestination(root, requested),
        }

        if (installPath(copy)) moved.push(copy)

        return []
      },
    )

    // Two host routes that now lead to one folder name one copy, and the
    // route kept for it already covers the other host route's spelling.
    for (const route of moved) {
      if (held.has(route.destination)) continue

      held.add(route.destination)
      portable?.push(route)
    }

    if (portable) lockRoutes[name] = portable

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
// in the host folder's resolved form, when that folder is a directory inside
// the home and a folder stands at the copy path. So the guidance check and
// sync still see the copy, and Atlas never writes or deletes through the old
// destination. Any other state keeps the route skipped, as before, because
// Atlas cannot show that the host route leads to a copy.
function movedDestination(root: PathValue, requested: string) {
  if (!isAbsolute(requested)) return undefined

  try {
    const folder = tryPhysicalPath(dirname(requested))

    if (folder === undefined || !stat(folder)?.isDirectory()) return undefined

    const copy = join(folder, basename(requested))

    return stat(copy)?.isDirectory() ? localRoute(root, copy) : undefined
  } catch {
    return undefined
  }
}

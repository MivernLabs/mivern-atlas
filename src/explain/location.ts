import { realpathSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { AtlasError } from '../errors/index.ts'
import {
  inside,
  isUnresolvable,
  portablePath,
  stat,
  tryPhysicalPath,
} from '../files/index.ts'
import { type Scope, userHome } from '../hosts/index.ts'
import { createProject, type ProjectContext } from '../project/index.ts'
import { mark } from '../output/index.ts'

export function explainLocation(options: {
  cwd: string
  path?: string | undefined
  scope: Scope
  home?: string | undefined
  projectRoot?: string | undefined
}): { context: ProjectContext; path: string; relativeDirectory?: string } {
  const { cwd, scope, home, projectRoot } = options
  const target = resolve(cwd, options.path ?? '.')

  if (projectRoot !== undefined)
    requireProjectPath(projectRoot, tryPhysicalPath(target))

  const existing = existingLocation(target)

  if (projectRoot !== undefined) requireProjectPath(projectRoot, existing.path)

  if (scope === 'user') {
    return {
      context: createProject(cwd, scope, home),
      path: portablePath(existing.path),
    }
  }

  const { path, directory } = existing
  const root = findProjectRoot(directory, home)

  if (projectRoot !== undefined) requireProjectPath(projectRoot, root)

  return {
    context: createProject(root),
    path: portablePath(path),
    relativeDirectory: portablePath(relative(root, directory)),
  }
}

function requireProjectPath(root: string, path: string | undefined): void {
  if (path === undefined || !inside(root, path))
    throw new AtlasError(
      'explain-path',
      'Use a path inside the launch project.',
    )
}

function findProjectRoot(directory: string, home?: string): string {
  const personalHome = tryPhysicalPath(userHome())

  const overrideHome =
    home === undefined ? undefined : tryPhysicalPath(userHome(home))

  let root = directory

  for (;;) {
    const atHome = root === personalHome || root === overrideHome
    const manifest = isManifestFile(join(root, 'atlas.json'))

    const legacy =
      !atHome &&
      stat(join(root, '.atlas'))?.isDirectory() &&
      isManifestFile(join(root, '.atlas', 'atlas.json'))

    if (manifest || legacy) return root

    const parent = dirname(root)

    if (atHome || parent === root) break

    root = parent
  }

  throw new AtlasError(
    'explain-project',
    'No Atlas project contains that path.',
    {
      next: [['Run ', mark('command', 'atlas init'), ' in the project root.']],
    },
  )
}

function isManifestFile(path: string): boolean {
  try {
    return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false
  } catch (error) {
    if (!isUnresolvable(error)) throw error

    return false
  }
}

function existingLocation(target: string): { path: string; directory: string } {
  const invalid = () =>
    new AtlasError(
      'explain-path',
      `Expected an existing file or directory at "${portablePath(target)}".`,
    )

  try {
    const entry = statSync(target, { throwIfNoEntry: false })

    if (!entry?.isDirectory() && !entry?.isFile()) throw invalid()

    const path = realpathSync(target)

    return { path, directory: entry.isDirectory() ? path : dirname(path) }
  } catch (error) {
    if (!isUnresolvable(error)) throw error

    throw invalid()
  }
}

import { realpathSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { AtlasError } from '../errors/index.ts'
import { portablePath, stat } from '../files/index.ts'
import { escapeHidden } from '../guidance/index.ts'
import { type Scope } from '../hosts/index.ts'
import { createProject, type ProjectContext } from '../project/index.ts'
import { mark } from '../output/index.ts'

export function explainLocation(options: {
  cwd: string
  path?: string
  scope: Scope
  home?: string
}): { context: ProjectContext; path: string; folder?: string } {
  const { cwd, scope, home } = options
  const target = resolve(cwd, options.path ?? '.')

  if (scope === 'user')
    return {
      context: createProject(cwd, scope, home),
      path: portablePath(target),
    }

  const entry = statSync(target, { throwIfNoEntry: false })

  if (!entry?.isDirectory() && !entry?.isFile())
    throw new AtlasError(
      'explain-path',
      `Expected an existing file or directory at "${escapeHidden(portablePath(target))}".`,
    )

  const path = realpathSync(target)
  const directory = entry.isDirectory() ? path : dirname(path)
  let root = directory

  for (;;) {
    if (
      stat(join(root, 'atlas.json')) ||
      stat(join(root, '.atlas', 'atlas.json'))
    ) {
      const folder = portablePath(relative(root, directory))

      return {
        context: createProject(root),
        path: portablePath(path),
        ...(folder && { folder }),
      }
    }

    const parent = dirname(root)

    if (parent === root) break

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

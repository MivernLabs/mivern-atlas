import { resolve } from 'node:path'
import { AtlasError } from '../errors/index.ts'
import { explainLocation } from '../explain/index.ts'
import { inside, tryPhysicalPath } from '../files/index.ts'
import { type Scope } from '../hosts/index.ts'
import { createProject, type ProjectContext } from '../project/index.ts'

export type ToolLocations = {
  readonly cwd: string
  readonly home: string | undefined
  context: (scope: Scope) => ProjectContext
}

export function toolLocations(
  cwd: string,
  home: string | undefined,
): ToolLocations {
  let launchProject: ProjectContext | AtlasError

  try {
    launchProject = explainLocation({ cwd, scope: 'project', home }).context
  } catch (error) {
    if (!(error instanceof AtlasError) || error.code !== 'explain-project')
      throw error

    launchProject = error
  }

  return {
    cwd,
    home,
    context(scope) {
      if (scope === 'user') return createProject(cwd, scope, home)
      if (launchProject instanceof AtlasError) throw launchProject

      return launchProject
    },
  }
}

export function checkProjectPath(root: string, path: string): void {
  const physical = tryPhysicalPath(resolve(root, path))

  // A dangling link or an unreadable folder gets the containment error too, so
  // the answer never tells an agent what exists outside the project.
  if (physical === undefined || !inside(root, physical))
    throw new AtlasError('mcp-path', 'Use a path inside the launch project.')
}

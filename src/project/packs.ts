import { packRequest } from '../manifest/index.ts'
import { type ProjectContext } from './context.ts'
import { validateProjectScope } from './scopes/index.ts'
import { type ProjectReport } from './report.ts'
import { reconcileProject } from './sync.ts'

export function removePack(
  context: ProjectContext,
  request: string,
  folder?: string,
): Promise<ProjectReport> {
  if (folder !== undefined) validateProjectScope(context, folder)

  const { name, version } = packRequest(request)

  if (version !== undefined)
    throw new Error('Remove a pack by name without @version.')

  return reconcileProject(context, { remove: { name, folder } })
}

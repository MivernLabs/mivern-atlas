import { join } from 'node:path'
import { checkStateReadAccess } from '../../files/index.ts'
import { type ProjectContext } from '../context.ts'
import { validateState } from '../write-lock.ts'

export function validatePublishState(
  context: ProjectContext,
  originalLink?: string,
): void {
  validateState(context, originalLink)

  if (context.scope !== 'project') return

  checkStateReadAccess(context.manifest)
  checkStateReadAccess(context.lockfile)
  checkStateReadAccess(join(context.directory, 'atlas.json'))
}

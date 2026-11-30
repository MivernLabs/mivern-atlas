import { join } from 'node:path'
import { AtlasError } from '../errors/index.ts'
import { mark } from '../output/index.ts'
import {
  stat,
  atlasDirectory,
  validateAtlasState,
  takeLock,
  heldLockError,
} from '../files/index.ts'
import {
  type ReadSkillPaths,
  readScopeSkillPaths,
  withSkillWriteLock,
} from '../skills/index.ts'
import {
  type ProjectContext,
  label,
  initCommand,
  destination,
  scopeFlags,
} from './context.ts'

export function lockError(context: ProjectContext): AtlasError {
  return heldLockError(label(context, join(context.directory, '.write-lock')))
}

export function hasDirectory(context: ProjectContext): boolean {
  return stat(atlasDirectory(context.root)) !== undefined
}

export function validateState(context: ProjectContext): void {
  validateAtlasState(context.root, context.scope === 'user')
}

// A guidance write takes the manifest lock and then the skill lock, the order
// skill add uses. A skill cannot start using a source between an upgrade's
// check and its write, and no skill command can record a copy that the
// guidance write did not see.
export function withUpgradeLock<T>(
  context: ProjectContext,
  action: (skillPaths: ReadSkillPaths) => Promise<T>,
  beforeRead?: () => void,
): Promise<T> {
  return withWriteLock(context, () => {
    beforeRead?.()

    return withSkillWriteLock(
      context.cwd,
      { scope: context.scope, flags: scopeFlags(context) },
      context.homeOverride,
      action,
    )
  })
}

// A dry run or preview plans guidance without the skill lock, so it reads the
// skill paths directly.
export function previewSkillPaths(context: ProjectContext) {
  return readScopeSkillPaths(
    context.cwd,
    { scope: context.scope, flags: scopeFlags(context) },
    context.homeOverride,
  )
}

export async function withWriteLock<T>(
  context: ProjectContext,
  action: () => Promise<T>,
): Promise<T> {
  requireAtlasState(context)

  const lock = join(destination(context, context.directory), '.write-lock')

  const held = takeLock(lock, () => lockError(context))

  try {
    return await action()
  } finally {
    if (stat(context.directory)?.isDirectory()) held.release()
  }
}

export function requireAtlasState(context: ProjectContext): void {
  validateState(context)

  if (!hasDirectory(context)) throw missingAtlasError(context)
}

export function missingAtlasError(context: ProjectContext): AtlasError {
  const init = initCommand(context)
  const project = context.scope === 'project'

  return new AtlasError('missing-atlas', 'Missing .atlas directory.', {
    next: [
      [
        'Run ',
        mark('command', project ? 'atlas init' : init),
        project ? ' in the project root.' : '.',
      ],
    ],
  })
}

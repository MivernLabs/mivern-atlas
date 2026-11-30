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
import { withSkillWriteLock } from '../skills/index.ts'
import {
  type ProjectContext,
  label,
  initCommand,
  destination,
} from './context.ts'
import { manifestLocation, rawManifest } from './manifest-file.ts'

export function lockError(context: ProjectContext): AtlasError {
  return heldLockError(label(context, join(context.directory, '.write-lock')))
}

export function hasDirectory(context: ProjectContext): boolean {
  return stat(atlasDirectory(context.root)) !== undefined
}

export function validateState(context: ProjectContext): void {
  validateAtlasState(context.root, context.scope === 'user')
}

// Any write that may upgrade atlas.json takes the manifest lock and then the
// skill lock, the order skill add uses, so a skill cannot start using a source
// between the upgrade's check and its write.
export function withUpgradeLock<T>(
  context: ProjectContext,
  action: () => Promise<T>,
  beforeRead?: () => void,
): Promise<T> {
  return withWriteLock(context, () => {
    beforeRead?.()

    const location = manifestLocation(context)

    const upgrades =
      stat(location.path) !== undefined &&
      rawManifest(context, location).schema === 1

    return upgrades
      ? withSkillWriteLock(
          context.cwd,
          context.scope,
          context.homeOverride,
          action,
        )
      : action()
  })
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

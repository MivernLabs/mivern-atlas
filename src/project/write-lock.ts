import { join } from 'node:path'
import {
  stat,
  atlasDirectory,
  validateAtlasState,
  takeLock,
} from '../files/index.ts'
import { withSkillWriteLock } from '../skills/index.ts'
import {
  type ProjectContext,
  label,
  initCommand,
  destination,
} from './context.ts'
import { manifestLocation, rawManifest } from './manifest-file.ts'

export function lockMessage(context: ProjectContext): string {
  return `Atlas has a write lock. Wait for the active command to finish. If it was interrupted, confirm no Atlas process is writing, remove ${label(context, join(context.directory, '.write-lock'))}, then rerun your command.`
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
): Promise<T> {
  return withWriteLock(context, () => {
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
  validateState(context)

  if (!hasDirectory(context)) {
    throw new Error(`Missing .atlas directory. Run ${initCommand(context)}.`)
  }

  const lock = join(destination(context, context.directory), '.write-lock')
  const held = takeLock(lock, () => new Error(lockMessage(context)))

  try {
    return await action()
  } finally {
    if (stat(context.directory)?.isDirectory()) held.release()
  }
}

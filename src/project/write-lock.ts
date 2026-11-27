import { join } from 'node:path'
import { mkdirSync, rmdirSync } from 'node:fs'
import {
  stat,
  atlasDirectory,
  validateAtlasState,
  fileIdentity,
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

  try {
    mkdirSync(lock)
  } catch (error) {
    if (stat(lock)) throw new Error(lockMessage(context))

    throw error
  }

  const identity = fileIdentity(lock)

  try {
    return await action()
  } finally {
    if (
      stat(context.directory)?.isDirectory() &&
      fileIdentity(lock) === identity
    )
      rmdirSync(lock)
  }
}

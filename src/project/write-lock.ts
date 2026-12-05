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
  destination,
  scopedStep,
  scopeFlags,
} from './context.ts'

export function lockError(context: ProjectContext): AtlasError {
  return heldLockError(label(context, join(context.directory, '.write-lock')))
}

export function hasDirectory(context: ProjectContext): boolean {
  return stat(atlasDirectory(context.root)) !== undefined
}

export function validateState(
  context: ProjectContext,
  originalLink?: string,
): void {
  validateAtlasState(context.root, context.scope === 'user', originalLink)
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
  return withWriteLock(context, (warned) => {
    beforeRead?.()

    return withSkillWriteLock(
      context.cwd,
      {
        scope: context.scope,
        flags: scopeFlags(context),
        home: context.homeOverride,
        warned,
      },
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
  action: (warned: Set<string>) => Promise<T>,
): Promise<T> {
  requireAtlasState(context)

  const lock = join(destination(context, context.directory), '.write-lock')
  const warned = new Set<string>()
  const held = takeLock(lock, () => lockError(context), warned)

  try {
    return await action(warned)
  } finally {
    if (stat(context.directory)?.isDirectory()) held.release()
  }
}

export function requireAtlasState(context: ProjectContext): void {
  validateState(context)

  if (!hasDirectory(context)) throw missingAtlasError(context)
}

export function missingAtlasError(context: ProjectContext): AtlasError {
  const step =
    context.scope === 'project'
      ? [mark('command', 'atlas init'), ' in the project root']
      : scopedStep(context, 'atlas init')

  return new AtlasError('missing-atlas', 'Missing .atlas directory.', {
    next: [['Run ', ...step, '.']],
  })
}

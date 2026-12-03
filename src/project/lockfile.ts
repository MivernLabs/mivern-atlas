import { readStateText } from '../files/index.ts'
import { type Lockfile, parseLockfile, invalidLockJson } from '../lock/index.ts'
import { type ProjectContext, destination, scopeFlags } from './context.ts'

export function readLock(context: ProjectContext): Lockfile | undefined {
  const flags = scopeFlags(context)

  const raw = readStateText(destination(context, context.lockfile), (cause) =>
    invalidLockJson(flags, cause),
  )

  return raw === undefined ? undefined : parseLockfile(raw, { flags })
}

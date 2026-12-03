import { readStateText } from '../files/index.ts'
import { type Lockfile, parseLockfile, invalidLockJson } from '../lock/index.ts'
import {
  type ProjectContext,
  destination,
  label,
  scopeFlags,
} from './context.ts'

export function readLock(context: ProjectContext): Lockfile | undefined {
  const flags = scopeFlags(context)

  const file = label(context, context.lockfile)

  const raw = readStateText(
    destination(context, context.lockfile),
    (cause) => invalidLockJson(file, flags, cause),
    file,
  )

  return raw === undefined
    ? undefined
    : parseLockfile(raw, { flags, label: file })
}

import { readStateText } from '../files/index.ts'
import { type Lockfile, parseLockfile } from '../lock/index.ts'
import { type ProjectContext, destination, scopeFlags } from './context.ts'

export function readLock(context: ProjectContext): Lockfile | undefined {
  const raw = readStateText(destination(context, context.lockfile))

  return raw === undefined
    ? undefined
    : parseLockfile(raw, { flags: scopeFlags(context) })
}

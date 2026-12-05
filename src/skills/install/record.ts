import { type PathValue } from '../../files/index.ts'
import { recordRoute } from '../routes.ts'
import { type InstallPath } from '../state/index.ts'
import { type InstallItem } from './plan.ts'

export function installRecord(
  root: PathValue,
  item: InstallItem,
  copy: { sha256: string; revision?: string | undefined },
  identity: string | undefined,
): InstallPath {
  // Moving a catalog can advance the lock while a current copy keeps its marker.
  const revision =
    item.action === 'current'
      ? (item.expected?.revision ?? copy.revision)
      : copy.revision

  return {
    ...recordRoute(root, item),
    identity,
    adopted: item.adopted || undefined,
    sha256: identity === undefined ? undefined : copy.sha256,
    revision: identity === undefined ? undefined : revision,
  }
}
